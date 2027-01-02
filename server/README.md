# Databasin server, stage one: following the Sheet

Runs on nmb-server next to the Google Sheet. The crew and the office keep using the Sheet exactly as they do now.

- The Google script writes every accepted change to a "Change List" tab. This server reads that list once a minute, over a connection it opens itself. No port is opened on the server.
- It works everything out again with its own rules (`src/apply.js`, `src/replay.js`) and keeps it in Postgres (`schema.sql`).
- Every night after 3 AM Eastern it compares itself with the Sheet, row by row, and writes one line to the "Server Check" tab. Differences with a known cause are listed apart from the ones someone should look at.
- It never changes the crew's data in the Sheet. It only writes that one line.

## Install or update

Deploy the Google script first and run `generateServerKey` in it once. Then, on the server:

    curl -fsSL https://raw.githubusercontent.com/G3Mech/nelson-marine-clock/main/server/install.sh | bash

Everything lives in `~/databasin`. The key is in `~/databasin/.env`, never in this repository.

## Commands

    ~/databasin/databasin status    what it last read, what is on file, the last comparison
    ~/databasin/databasin check     compare with the Sheet now
    ~/databasin/databasin reload    load everything from the Sheet again
    ~/databasin/databasin logs      recent messages

To stop it: `cd ~/databasin && docker compose down`. That keeps the database. To shut it out of the Sheet, run `disableServerKey` in the Google script.

## Tests

The tests run the real Google script on a pretend Sheet and compare it with this server after random weeks of work. They need a throwaway Postgres, because they wipe it.

    CODE_GS=/path/to/Code.gs OLD_CODE_GS=/path/to/previous/Code.gs DATABASE_URL=postgres://... npm test
