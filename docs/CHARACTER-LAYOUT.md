# Character layout workaround for Linux build 2205802

**Failed gameplay validation.** On build 2205802, Station 195 still crashed seven seconds after joining with the workaround active. The original missing-layout assertion was absent, but the process reported an invalid read at 0x10 and remained registered as ready. The cause of the second crash is unconfirmed. Keep this disabled on new deployments.

This optional workaround targets a fatal missing character layout during login.
It handles a missing entry and checks for a missing layout at the observed caller.
It changes the component lookup's behavior for all callers in that container.
Other callers and future builds may fail differently. This is a temporary local
workaround pending an upstream fix. No player records are edited.

Use only after testing with the exact supported Linux image. The opt-in flag
is an empty file named `config/enable-character-layout-2205802`. The start hook
checks the whole executable digest and both original byte sequences, then verifies
the candidate digest before atomic replacement in the map's writable layer.
It skips other builds. Look for the marker `Character layout 2205802: installed`
or `already active` during startup. Never change a digest to force acceptance.

After a backup, restart an unoccupied map first. Verify its current-start logs,
world partition and a full login, travel and logout cycle before wider use.
A healthy container alone cannot rule out a stalled map after SIGSEGV.
For rollback remove the flag and recreate affected map containers from the original
image with the same saved data. A plain restart retains the writable layer.
Do not delete volumes. Test with `python3 -B scripts/test_character_layout.py`.
