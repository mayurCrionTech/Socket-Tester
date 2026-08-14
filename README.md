# live-data Socket Tester

A React/Vite Socket.IO tester for the `/live-data` namespace.

## Tag lookup is now fully local

The app no longer uses MongoDB, Mongoose, Express, or the small tag lookup API.
Tag metadata is loaded from:

```text
src/data/tags.json
```

Export the `tag_lives` collection from MongoDB as JSON and replace this file with that export.
The expected format is MongoDB Extended JSON, for example:

```json
[
  {
    "_id": { "$oid": "699426acbfb07d6db0000500" },
    "tagname": "YOUR_TAG_NAME",
    "unit": "Bar",
    "plcName": "YOUR_PLC_Name"
  }
]
```

The app converts `_id.$oid` to a string internally.

## Search tag

The Search tag field searches the local JSON by:

- `tagname` — case-insensitive partial match
- `_id` — case-insensitive partial match

Selecting a result adds its Mongo ObjectId to the join payload.

## Latest values

The Latest values table has a search field directly below every column:

- Emit key
- Tag id
- Tag name
- Value
- Timestamp

Filters can be combined.

## Important architecture note

You do **not** need the tag lookup backend anymore. However, the Socket.IO backend is still required because this application connects to it to receive live events.

```text
MongoDB tag_lives export
        |
        v
src/data/tags.json
        |
        v
React app
  |         \
  |          -> local tag search / tag metadata
  v
Socket.IO backend  -> live values/events
```

## Run

```bash
npm install
npm run dev
```

For a production build:

```bash
npm run build
npm run preview
```

No `.env`, MongoDB connection, Express server, or tag API is required by the frontend.
