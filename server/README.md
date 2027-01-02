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

## The practice copy of Inlet

Inlet running entirely on nmb-server, to try before the crew moves off the Sheet. It is a separate project
(`inlet-practice`) with its own database. The live app, the Sheet and the comparison don't know it is there.

    curl -fsSL https://raw.githubusercontent.com/G3Mech/nelson-marine-clock/main/server/practice/install.sh | bash

- It starts from a copy of the Databasin records, without customers' phone numbers, emails or addresses. The real ones are only read.
- It serves the same page files as the live app. `src/pages.js` points each copy at this server as it is handed out, and stops if a page would still reach Google.
- Every page has an orange PRACTICE border. Yard Wi-Fi only, at https://inlet.nelsonmarinebasin.com
- The install asks for the crew and office passcodes already in use, so nobody learns a new one. They are kept scrambled, only on the server. The live app's passcodes never change.
- A phone types the passcode once and gets a hidden key of its own. `/phones` (Office passcode) lists them, turns one off, and shows changes that could not be used.
- A phone keeps a waiting tap for as long as it takes, and anything refused is kept in `refused`.
- `~/inlet-practice/practice` takes `status`, `passcode crew`, `passcode office`, `fresh` (copy the records again), `stop`, `start`, `logs`.

`src/live.js` checks and makes changes, `src/reads.js` answers, `src/web.js` is the web server, `src/access.js` is signing in.
`test/live.test.js` sends the same made-up weeks to the real Code.gs and to this, and compares every answer.
