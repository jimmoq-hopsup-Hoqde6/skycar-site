# When a page is older than the site

A page that was open during an update keeps its old code. Our readers are strict, so an answer with a new field is refused, and the page
said "We couldn't load your jobs" until it was opened again (seen by the owner on 1 January 2027, right after an update).

`next.config.ts` puts the version (the commit) into the page and on every answer as `X-Skycar-Version`. When the technician's inbox, the
calendar or the customer's booking can't read an answer and the versions differ, the page reloads itself (`src/features/app-version.ts`),
once for each new version. Answers that can be read never cause a reload, so nothing that is being typed is lost to an update.

It protects updates after the one that brings it. A new page that reads an answer strictly should call `reloadOldPage()` in the same place.
