# Control dynamics in an effect chain

## What you will make

Reduce level differences while choosing how much of each attack passes through.

1. Add **Compressor** in **Track effects**. Use material with clear loud and quiet notes. Lower **Compressor threshold** until the louder parts change noticeably.
2. Compare a gentle **Compressor ratio** with a stronger one. Higher ratios apply more gain reduction above the threshold.
3. Adjust **Compressor attack**. A slower attack preserves more of a note's initial transient; a faster attack controls it sooner. This device adds no lookahead, so the first transient can pass before reduction develops.
4. Adjust **Compressor release** until gain recovery fits the phrase. Increase **Compressor knee** for a more gradual transition into compression.
5. Use **Compressor makeup** to compare the result at a useful listening level. Bypass and re-enable the effect, then compare again in the full mix.

The detector links the stereo channels so a loud event on either side reduces both by the same amount. For parallel compression, put the compressor in one rack branch, retain a clear branch, and balance their levels. Watch total level when the branches are mixed.

## Learn integration

Action: `compressor-effect-edited`. Suggested checks: a compressor exists; threshold and ratio change; attack changes; release changes; a parallel rack contains the compressor for the advanced step.
