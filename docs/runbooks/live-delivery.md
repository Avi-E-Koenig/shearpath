# Live delivery runbook

The live-delivery consumer in `events` sends each numbered outbox event to its Socket.IO rooms ([ADR 0013](../adr/0013-websocket-live-updates.md)). Its position is `platform.consumer_checkpoint` (consumer `live-delivery`): the last `publication_seq` it sent.

## Delivery stopped at an event too large to send

**Symptom.** `events`' `GET /health` returns 503 with `live delivery is failing: event <seq> (<type>) is too large to send live: <bytes> bytes`, and its log shows the same error once. Browsers stop receiving live updates in every workspace; replay still works.

**Why.** A live message must fit one PostgreSQL `NOTIFY` (under 8000 bytes). Delivery sent every event before `<seq>`, then stopped rather than skip one silently.

**Fix.** Move the checkpoint onto the event, so delivery resumes after it. Browsers that need it get it through replay or a re-query. In the environment's database, as `shearpath_events` (or the migrator):

```sql
-- Check first: the checkpoint should be <seq> - 1.
SELECT publication_seq FROM platform.consumer_checkpoint WHERE consumer = 'live-delivery';
UPDATE platform.consumer_checkpoint SET publication_seq = <seq>
WHERE consumer = 'live-delivery' AND publication_seq = <seq> - 1;
```

Then file an issue for the event type: its payload needs a bound, or the event should carry less.
