# Pivot reader (vendored, GPL-3.0)

Unmodified copies of `codecs/piv_codec.py`, `piv_legacy.py`, `piv_legacy_v2.py`,
`piv_legacy_v4.py`, `piv_side_tables.py` and `image_stream.py` from
[StykAnimate](https://github.com/filippocalippo/StykAnimate-App) at commit
ec409ec, © filippocalippo, **GPL-3.0**. StykAnimate reverse-engineered the
Pivot format for interoperability; neither it nor rigkit is affiliated with
Pivot Animator.

**Licence warning:** these files are GPL-3.0, unlike the rest of rigkit. They
are here for private use only. Before rigkit is published under MIT, remove
this folder (and `js/lib/pivfile.py`'s use of it) or replace it with a
clean-room reader. rigkit runs them as a separate `python3` process
(`js/lib/pivfile.py`) and doesn't link them.
