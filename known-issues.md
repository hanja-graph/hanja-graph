# Bugs
* The OPFS provider depends on nested workers, which Safari long refused to support
  (see [this bug](https://bugs.webkit.org/show_bug.cgi?id=25212), fixed in 2022).
  Recent Safari versions should work, but older ones fall back to the KVVFS
  (localStorage) provider, which exceeds the storage size limit on Safari on macOS
  and iOS, so much of the seed database can't be loaded there.
* When the database is already open in another browser tab, the OPFS provider
  cannot be acquired by the second tab; the app surfaces an error and asks the
  user to close the other tab.

# Outstanding features
* Importing Anki databases.
* A centralized landing page.
* Design improvements.