# When a technician answers

A customer with Skycar open hears a short Skycar sound and sees a note at the top of the page when a technician answers (D-038).
The note's button opens the answer. It works on every customer page, not on the technician, staff or sign-in pages.

| Answer | The note says | It opens |
| --- | --- | --- |
| A quote, or a changed one | "Paint Studio sent you a quote" | The quotes on the booking |
| A chat message | "Paint Studio sent you a message" | That conversation |
| A suggested day and time | "Paint Studio suggested a day and time" | The panel to accept it |
| A yes to the customer's own time | "Paint Studio accepted your time" | The booking |
| Someone else paid ([PAYER_LINKS.md](PAYER_LINKS.md)) | "Dad paid for your booking" | The booking |

## Rules

- **The note works on its own.** Phones only allow sound after a tap on the page, and a phone on silent stays silent. A sound that
  isn't allowed is skipped, never played late.
- **Once for each reply.** The phone remembers the numbers of the replies it has told about (`skycar-replies` in local storage, the
  last 200, no names or text). Several at once play one sound. The note stays until it is opened or closed.
- **Opening the booking counts as seeing it.** Only what arrives after that is news. In a chat that is already open, the message
  itself is the sign, so only the sound plays.
- **The opening goes first.** While its door is down, replies wait.
- The speaker on the note is the same setting as the one on the opening screen.
- **A closed app can't play our sound.** Email tells the customer then ([NOTIFICATIONS.md](NOTIFICATIONS.md)). When they come back, the note
  is there, with the sound if the phone still allows it.

## Going easy on the connection

The page asks `GET /api/v1/care/replies` for a signed-in customer, and `GET /api/v1/care/journey/{id}/replies` for each of the last three
requests sent from this phone without an account. The answers are tiny and never contain a message or a price:
`{"signed_in":false,"waiting":true,"replies":[{"id":"quote:…","kind":"quote","job":"…","name":"Paint Studio","at":"…"}]}`.

- Every 30 seconds for ten minutes, then every minute. Every two minutes on a slow or data-saving connection. After a failure the
  pause doubles, up to five minutes.
- Not at all while the page is hidden, without a signal, or when no technician can answer (`waiting: false`). It asks straight away when the
  customer or the signal comes back. Someone without an account or a request is asked about once.
- The booking page already looks for quotes every 15 seconds (D-030). The two tell each other, so the quote and the sound come together.

## The sound

`scripts/sounds/make-reply.py` calculates `public/sounds/reply.mp3`: three rising notes in the key and voice of the opening signature, about one
second, so it doesn't drag. There are no recordings or samples from anyone else.

No database script or setting is needed. `tests/ui/replies.mjs` walks all of this.
