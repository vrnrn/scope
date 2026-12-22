# Recipes

Each recipe is a complete document you can start from. Keep ids short and stable; put the
explanation in notes and prose, not in labels.

## A service map

The top level is what a newcomer needs first: who uses the system, the 5–9 deployable parts,
the stores and the third parties. Everything else nests inside.

````scope
---
title: Shop — service map
description: Every service, store and third party, and how they talk.
---

# Shop

::: Shop {id: shop, dir: right}
actor customer "Customer"
ui web "Storefront"
  > Next.js, server-rendered.
system platform "Platform"
  service api "API"
    > Public HTTP API. Stateless.
    module cart "Cart"
    module orders "Orders"
  service worker "Worker"
    > Runs jobs from the queue.
  queue jobs "Jobs"
  store db "Postgres"
    > Orders, carts, customers.
external stripe "Stripe"
  > Card payments.

customer -> web
web -> platform.api "HTTPS"
orders => db "writes"
orders ~> jobs "order.placed"
jobs ~> worker
worker -> stripe "charge"
cart -- db
:::

The [[orders]] module owns every write to [[db|the database]].
````

## A request-flow tour

A tour tells one story from the outside in. Use edge steps for hand-offs so the reader sees
the connection light up, and node steps for "what happens here".

````scope
::: Checkout {id: co}
actor user "Customer"
ui web "Storefront"
service api "API"
  fn placeOrder(cart: Cart): Order
    > Validates stock, prices the cart and stores the order.
queue jobs "Jobs"
service worker "Worker"
  fn charge(order: OrderId): void
external stripe "Stripe"

user -> web
web -> api.placeOrder
api.placeOrder ~> jobs
jobs ~> worker.charge
worker.charge -> stripe

tour order "Place an order"
  user                         The customer presses *Buy*.
  web -> api.placeOrder        The storefront posts the cart over HTTPS.
  api.placeOrder               Stock is checked and the order stored in one transaction.
  api.placeOrder -> jobs       An `order.placed` job is queued; the customer gets an answer now.
  jobs -> worker.charge        The worker picks the job up.
  worker.charge -> stripe      The card is charged; failures retry with backoff.
:::
````

## A data model

Classes for entities, notes for the invariants, `--` for relations, `=>` for who writes.

````scope
::: Data model {id: data}
service orders "Orders service"
store db "Postgres"
  class Customer
    > One row per account. Email is unique.
  class Order
    > Immutable once placed; corrections are new rows.
    fn total(): Money
  class LineItem
    > Price is copied at purchase time.

db.Customer -- db.Order "places"
db.Order -- db.LineItem "contains"
orders => db.Order "writes"
:::
````

## A codebase map from `scope gen`

```bash
scope gen . -o docs/map.scope                # re-run any time: only the generated block changes
scope gen . -o docs/map.scope --depth 3      # a very large repository: stop at a level, edges fold up
```

Then write `docs/index.scope` by hand: a short curated world for the big picture, with the
generated map mounted under the part it describes, so readers can zoom from the story into the
real code. The generated file starts with a `title`, so a site lists it as a page of its own.
Delete that line to make it only a part of the page that mounts it; `scope gen` does not put it back.

The map names files after their file name: `server.ts` is `server_ts`. Link to one by the shortest
name that is unique, such as `[[server_ts|server.ts]]` or `[[code.api.server_ts|server.ts]]`.

```text
::: Overview {id: overview}
system app "App"
  module code "Source" @ ./map.scope
:::
```

Curate, don't copy: the hand-written world names the parts and says why they exist; the
generated map supplies the files and functions underneath.

## A design doc / RFC

Show the current system and the proposal in **one** world, using `status` to mark what changes,
and embed views of the parts each section discusses.

````scope
---
title: "RFC: Move payments to an outbox"
description: Charge cards from a worker instead of inside the request.
author: Ada Lovelace
date: 2026-12-01
status: proposed
tags: rfc, payments
---

# RFC: Move payments to an outbox

## Context

Today the API charges the card while the customer waits. When Stripe is slow, checkout is slow.

## Proposal

::: Payments {id: pay, dir: right}
ui web "Storefront"
service api "API"
  fn placeOrder(cart: Cart): Order {status: changed}
    > No longer calls Stripe; writes an outbox row in the same transaction.
  fn chargeInline(order: Order): void {status: deprecated}
store db "Postgres"
  class outbox "Outbox" {status: new}
service relay "Outbox relay" {status: new}
  > Polls the outbox and publishes jobs.
service worker "Payment worker" {status: planned}
external stripe "Stripe"

web -> api.placeOrder
api.placeOrder => db.outbox
relay -> db.outbox "polls"
relay ~> worker "payment.requested"
worker -> stripe
api.chargeInline -> stripe
:::

The request path ends at the database:

![[pay/api|The API after the change]]

## Alternatives

| Option | Latency | Exactly once | Effort |
|---|---|---|---|
| Keep charging inline | high | yes | none |
| Outbox + relay | low | yes | medium |
| Fire-and-forget queue | low | no | low |

Table: Options we considered.

## Rollout

- [ ] Ship the outbox table and relay behind a flag
- [ ] Move 10% of traffic
- [ ] Remove `chargeInline`

+++ Open questions
- How long do we keep processed outbox rows?
- Do refunds use the same path?
+++
````

## An ADR

One decision per page. The `Decision:` callout is the answer; keep the context short and the
consequences honest.

````scope
---
title: "ADR 7: One Postgres per service"
status: accepted
date: 2026-11-20
tags: adr
---

# ADR 7: One Postgres per service

## Context

Three services share one database, so schema changes need three teams.

> Decision: Each service owns its own Postgres database. Services read each other's data only
> through APIs or events.
>
> We accept duplicated reference data in exchange for independent deploys.

## Consequences

- Cross-service reports move to the warehouse, fed by events.
- Migrations are per service and need no coordination.

Warning: The `orders` → `billing` join in the nightly report breaks; it moves to the warehouse
first.

## Status

Supersedes [ADR 3](adr-003.scope).
````

## A docs site

```text
docs/
  index.scope            home page (else a landing page of cards is generated)
  architecture.scope     order: 1
  guides/index.scope     names and leads the "Guides" group
  guides/setup.scope
  adr/adr-007.scope
  map.scope              generated, title removed, mounted by architecture.scope → not a page of its own
```

`scope serve docs/` while writing, `scope check docs/` in CI, `scope build docs/ -o site/` to
publish. Use front matter `order` to sort, `nav: false` for pages that should exist but not be
listed, `search: false` to keep a page out of search.
