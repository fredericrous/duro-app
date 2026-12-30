+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# join invite with no token shows an empty-title 404 page

## Question

`join.daddyshome.fr/invite` with no token shows a 404 page with an empty title.
Its "Go to home" link points to `/`, which also returns 404 on that host. Found
by the serene-comet session (homelab PR 2761). Give the page a title and a link
that resolves on join (or drop the link), then check it on the deployed host.

## Look at

- The invite route's not-found handling and the 404 page component.

## Answer looks like

`/invite` without a token renders a titled page whose link does not lead to a 404.
