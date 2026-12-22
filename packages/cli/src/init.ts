// `scope init`: a starter document that teaches the format by using every part of it once.

/** `file` is the name it is saved under: its one `src` link points to the document itself, so `scope check` finds it. */
export function starterDocument(date = new Date().toISOString().slice(0, 10), file = 'architecture.scope'): string {
  return `---
title: Bookshelf — architecture
description: How the Bookshelf lending service is put together. A starter document: edit it into your own.
author: Your Name
date: ${date}
status: draft
tags: architecture, starter
---

# Bookshelf

Bookshelf lets readers search a library catalogue and borrow books. This page is a **Scope** document:
prose written like Markdown, with live diagrams you can zoom into. Run \`scope serve\` on this file and
every save updates the page.

Tip: Scroll or pinch inside the diagram to zoom. Boxes open up as you get closer — the platform into
services, services into modules, modules into functions with their signatures. Press **t** for the tour.

## The system at a glance

::: Bookshelf {id: shelf, height: 64}
actor reader "Reader"
  > Anyone with a library card.
ui web "Web app"
  > The single-page app readers use to search and borrow.

system platform "Platform"
  > Everything we run ourselves.
  service api "API"
    > Public HTTP API. Stateless, so it scales horizontally.
    module catalog "Catalog"
      > Finding books.
      fn search(query: string, page: number): Book[]
        > Full-text search over titles and authors, ranked by how often a book is borrowed.
      fn get(id: BookId): Book {src: "${file}:1"}
        > One book with live availability. Cached for 60 seconds.
      search -> get "details"
    module loans "Loans"
      > Borrowing and returning.
      fn borrow(reader: ReaderId, book: BookId): Loan
        > Reserves a free copy and starts the loan clock. Fails when every copy is out.
      fn giveBack(loan: LoanId): void
        > Ends the loan and frees the copy.
      fn remind(): void {status: planned}
        > Nightly job that emails readers whose loans are due tomorrow.
  store db "Database"
    > Postgres: books, copies, readers and loans.
  queue events "Loan events"
    > Every loan change, for reporting.

external mail "Email provider" {status: planned, link: "https://example.com/mail"}
  > Transactional email. Not chosen yet.

reader -> web
web -> platform.api "HTTPS"
catalog -> db "reads"
loans.borrow => db "writes"
loans.giveBack => db
loans.borrow ~> events "loan.started"
loans.remind ~> mail
events -- db "replayable from"

tour borrow "Borrow a book"
  reader                    A reader finds a book and presses *Borrow*.
  web -> api                The web app calls the API over HTTPS.
  loans.borrow              The API reserves a free copy…
  loans.borrow -> db        …writes the loan in one transaction…
  events                    …and publishes \`loan.started\` for reporting.
:::

Arrows say how parts talk:

\`->\`
: a call that waits for an answer
\`~>\`
: an event or other asynchronous message (dashed)
\`=>\`
: data being written or moved (heavy)
\`--\`
: a plain association, without a direction

Refer to any box from the prose — [[catalog.search]], or [[loans.borrow|borrowing]] — and the
diagram flies to it when you click.

## Borrowing

Note: A diagram can appear more than once. The figure below is the same world as above, framed on
the Loans module: edit the world once, and every view of it follows.

![[shelf/platform.api.loans|The loans module, up close]]

The rule we care about most:

> Important: A copy is never lent twice. \`borrow\` takes a row lock on the copy, so two readers
> pressing *Borrow* at the same moment cannot both win.

\`\`\`ts src/loans.ts
export async function borrow(reader: ReaderId, book: BookId): Promise<Loan> {
  return db.transaction(async (tx) => {
    const copy = await tx.freeCopy(book, { lock: true });
    if (!copy) throw new NoCopyLeft(book);
    return tx.insertLoan({ reader, copy, due: inDays(21) });
  });
}
\`\`\`

## What is next

- [x] Search and borrowing
- [ ] Reminder emails — the boxes marked *planned* above
- [ ] ~~Paper notices~~ dropped in favour of email

Decision: We keep one database until loans pass 50 per second; the event stream lets us split
reporting out later without touching the API.
`;
}
