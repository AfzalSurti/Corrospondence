"""Finding things in the database for the AI: clauses, agreement pages and earlier letters.

Software does the finding, never the AI, so everything the AI is shown really exists.
Used by drafting.py (letters) and questions.py ("Ask the agreement").
"""

from __future__ import annotations

import re

MAX_CLAUSES = 16
MAX_EARLIER_LETTERS = 5

AGREEMENT_LABEL = {
    "client_contractor": "Contract Agreement between the Authority and the Contractor",
    "client_ae": "Agreement between the Authority and the Authority's Engineer",
}

# Any of the words, not all of them: a long question never has all its words in one clause.
ANY_WORD_QUERY = """(SELECT to_tsquery('simple', string_agg(quote_literal(lexeme), ' | '))
                       FROM unnest(to_tsvector('english', %(words)s))
                      WHERE lexeme ~ '^[[:alnum:]._/-]+$')"""


def inside_tags(text) -> str:
    """Text from letters and agreements goes between tags; it must not be able to close them."""
    return re.sub(r"<\s*/?\s*(incoming_letter|earlier_letters?|instructions|clauses?|pages?|question|letter|p|request|conversation|documents?|documents_available|reference_files?|reference|points?|draft|problems?|summary|project|our_role)\b",
                  "(", str(text or ""), flags=re.I)


def take_turns(lists: list[list]) -> list:
    """The first of every list, then the second of every list ...: no search fills all the places alone."""
    longest = max(map(len, lists), default=0)
    return [row[i] for i in range(longest) for row in lists if i < len(row)]


def find_clauses(conn, agreements: list[dict], numbers: list[str], terms: list[str],
                 any_words: str | None = None) -> list[dict]:
    """The clauses in force for these numbers, then those matching the search terms."""
    found: list[dict] = []
    seen: set[tuple[int, str]] = set()

    def add(agreement: dict, clause_no: str) -> None:
        if len(found) >= MAX_CLAUSES or (agreement["id"], clause_no) in seen:
            return
        seen.add((agreement["id"], clause_no))
        r = conn.execute("SELECT clause_in_force(%s, %s) AS r", (agreement["id"], clause_no)).fetchone()["r"]
        if not r or not r.get("text"):
            return
        steps = r.get("history") or []
        last = steps[-1] if steps else {}
        found.append({
            "agreement_id": agreement["id"], "agreement_type": agreement["type"],
            "agreement_label": AGREEMENT_LABEL.get(agreement["type"], ""),
            "clause_no": clause_no, "clause_id": r.get("clause_id"), "title": r.get("title"),
            "text": r["text"], "pending": bool(r.get("pending")),
            "pages": ", ".join(sorted({f"p.{s['page_from']}" for s in steps if s.get("page_from")})),
            "document_id": last.get("document_id"), "page": last.get("page_from"),
        })

    for number in numbers:
        if terms and len(found) >= MAX_CLAUSES - 5:
            break  # a letter that cites many clauses still gets those on its subject
        for agreement in agreements:
            add(agreement, number)
    def search(query: str, words: str, limit: int) -> list[list[tuple]]:
        return [[(agreement, row["clause_no"]) for row in conn.execute(
            f"""WITH s AS MATERIALIZED (SELECT {query} AS q)
                SELECT clause_no, max(ts_rank(search_index, s.q)) AS rank
                  FROM clauses, s
                 WHERE agreement_id = %(agreement)s AND clause_no IS NOT NULL AND search_index @@ s.q
                 GROUP BY clause_no ORDER BY rank DESC, clause_no LIMIT %(limit)s""",
            {"words": words, "agreement": agreement["id"], "limit": limit}).fetchall()] for agreement in agreements]

    results: list[list[tuple]] = []
    for term in terms:
        rows = search("websearch_to_tsquery('english', %(words)s)", term, 3)
        # No clause has all these words: take the best with some of them.
        results += rows if any(rows) else search(ANY_WORD_QUERY, term, 2)
    for agreement, clause_no in take_turns(results):
        add(agreement, clause_no)
    if any_words:
        for agreement, clause_no in take_turns(search(ANY_WORD_QUERY, any_words, 3)):
            add(agreement, clause_no)
    return found


def find_pages(conn, agreements: list[dict], words: str, limit: int = 4) -> list[dict]:
    """The best matching pages: tables and schedules are often not inside any clause."""
    if not words.strip() or not agreements:
        return []
    return conn.execute(
        f"""WITH s AS MATERIALIZED (SELECT {ANY_WORD_QUERY} AS q)
            SELECT p.document_id, p.page_no AS page, p.text, d.file_name, a.type AS agreement_type
              FROM s, pages p JOIN documents d ON d.id = p.document_id JOIN agreements a ON a.id = d.agreement_id
             WHERE a.id = ANY(%(agreements)s) AND p.search_index @@ s.q
             ORDER BY ts_rank_cd(p.search_index, s.q, 1) DESC, p.id LIMIT %(limit)s""",
        {"words": words, "agreements": [a["id"] for a in agreements], "limit": limit},
    ).fetchall()


def find_earlier_letters(conn, letter: dict, incoming: dict | None, words: str) -> list[dict]:
    """Earlier letters on the same subject: ours (issued only) and received ones. A letter whose
    number is written in the incoming letter always comes first."""
    if not words.strip():
        return []
    cited_in = f"{(incoming or {}).get('subject') or ''}\n{(incoming or {}).get('body') or ''}"
    rows = conn.execute(
        f"""WITH q AS (SELECT {ANY_WORD_QUERY} AS q), all_letters AS (
              SELECT 'ours' AS kind, l.id, l.letter_no AS number, l.letter_date AS date, l.subject, v.body,
                     coalesce(l.to_name, l.to_party) AS party, ts_rank_cd(v.search_index, q.q, 1) AS rank,
                     v.search_index @@ q.q AS matches
                FROM q, letters l JOIN LATERAL (SELECT body, search_index FROM letter_versions
                       WHERE letter_id = l.id ORDER BY version_no DESC LIMIT 1) v ON true
               WHERE l.project_id = %(project)s AND l.status = 'issued' AND l.id <> %(letter)s
              UNION ALL
              SELECT 'received', i.id, i.reference_no, i.letter_date, i.subject, i.body,
                     coalesce(i.sender_name, i.from_party), ts_rank_cd(i.search_index, q.q, 1), i.search_index @@ q.q
                FROM q, incoming i
               WHERE i.project_id = %(project)s AND i.id <> %(incoming)s)
            SELECT kind, id, number, date, subject, body, party,
                   (length(coalesce(number, '')) >= 4 AND position(lower(number) IN lower(%(cited_in)s)) > 0) AS cited
              FROM all_letters
             WHERE matches OR (length(coalesce(number, '')) >= 4 AND position(lower(number) IN lower(%(cited_in)s)) > 0)
             ORDER BY cited DESC, rank DESC, date DESC NULLS LAST, id DESC LIMIT %(limit)s""",
        {"words": words, "project": letter["project_id"], "letter": letter["id"],
         "incoming": (incoming or {}).get("id") or 0, "cited_in": cited_in, "limit": MAX_EARLIER_LETTERS},
    ).fetchall()
    return rows
