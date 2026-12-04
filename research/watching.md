# Watching: shipped changes waiting to be read

One row per shipped change whose effect we haven't read yet. The read step re-runs each row once its *Read on*
date has come, then removes it or moves the date.

| Shipped | Change | What should move, and the command | Read on |
|---|---|---|---|
