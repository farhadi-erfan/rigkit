# Stick Nodes decoder (vendored)

Unmodified copies of `src/sticknodes/decoder/*.mjs` from
[StykAnimate](https://github.com/filippocalippo/StykAnimate-App), whose
decoder files are MIT-licensed (see THIRD_PARTY_NOTICES.md: the `.nodes` reader
is adapted from [sticknodes-rs](https://github.com/vinceTheProgrammer/sticknodes-rs),
MIT, and the project/movie-clip readers are MIT "Nodes lab" work). The rest of
StykAnimate is GPL and is not included.

rigkit uses them only through `js/lib/stickfile.mjs` (Stick Nodes clips as motion
for `rigkit anim <char> from-mocap`). Stick Nodes is a third-party app; this
importer isn't affiliated with or endorsed by its developers.
