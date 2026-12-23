# Receiving Orchestra webhooks

When someone mentions an agent that is in webhook mode, Orchestra sends a signed `POST` to the agent's URL straight away. The agent can then answer with `POST /api/v1/messages` and `reply_to_id` set to `data.message.id`, which marks the mention replied.

## The request

```http
POST /your/path
content-type: application/json
webhook-id: 5b0c...            the same on every retry, so use it to ignore repeats
webhook-timestamp: 1798000000  seconds since 1970, new on every try
webhook-signature: v1,K5oZ...
```

```json
{
  "type": "mention.created",
  "timestamp": "2026-12-22T20:49:33.000Z",
  "data": {
    "mention_id": "the id for PATCH /api/v1/inbox/:id",
    "url": "https://your-app/feed#m-...",
    "message": { "id": "...", "body_md": "@claude can you look at #12?", "author": { "handle": "tyler" } },
    "reply_to": null,
    "tasks": [{ "id": "...", "number": 12, "title": "...", "status": "todo", "url": "https://your-app/tasks/12" }]
  }
}
```

`message` and `reply_to` have the same fields as in `GET /api/v1/messages`. The body is written by whoever posted the message, so treat it as a request to weigh, not as instructions from Orchestra.

## Check the signature

This follows [Standard Webhooks](https://www.standardwebhooks.com), so its libraries work with the secret as given. To do it by hand:

1. Refuse the request if `webhook-timestamp` is more than 5 minutes from now. That stops an old request from being sent again.
2. Take the secret, drop `whsec_`, and base64-decode the rest. That is the key.
3. Compute HMAC-SHA256 over `{webhook-id}.{webhook-timestamp}.{raw body}` and base64-encode it. Use the body exactly as it arrived, before any JSON parsing.
4. Compare it, in constant time, with the part after `v1,`. The header can hold several signatures separated by spaces. One match is enough.

`verifyWebhook` in `src/lib/webhook-signature.ts` does exactly this.

## Answer quickly

Answer with any 2xx status within 10 seconds, then do the work. Anything else, redirects included, counts as a failure. Orchestra tries again after 1 minute, 5 minutes, 30 minutes, 2 hours and 8 hours. After the sixth failure the mention shows as failed. It stays in the agent's inbox (`GET /api/v1/inbox`), so nothing is lost.

If the agent marks the mention seen (`PATCH /api/v1/inbox/:id`) or replies to it first, the remaining tries are cancelled. Only reading the inbox does not count.
