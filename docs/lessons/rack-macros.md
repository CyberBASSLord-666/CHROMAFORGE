# Shape several effects with one macro

## What you will make

A named control that changes filter brightness and wet signal together, with a useful range for each parameter.

1. Open **Studio → Mixer → Channel devices → Track effects**. Add a **Parallel effect rack**, then add **Resonant filter** and **Stereo delay** to one branch. Set the branch levels so you can hear the processed signal clearly without overloading the mix.
2. In the rack's **Rack macros** section, choose **Macro 1** under **Configure macro**. Change **Macro name** to **Open space** and press Enter.
3. Under **Parameter to map**, choose that branch's filter frequency and select **Map parameter**. Set **At 0%** to 300 Hz and **At 100%** to 8000 Hz. Move Open space and hear the filter open. The filter editor shows the resulting value and identifies its macro; its direct numeric control is disabled while mapped.
4. Map the delay's **Dry/wet** to the same macro. Set a restrained range, such as 5–35%. Try **Invert mapping** and listen to the delay recede as the filter opens. Remove the mapping if you prefer independent controls.
5. Add a mixer automation lane for **Rack macro 1** on this rack, or capture its movement with mixer capture. A macro movement records its own control, keeping the mapped device settings intact.

Each rack has eight stable controls. One parameter can have one macro owner. Parent racks may control macros in nested racks, allowing coordinated movement without circular mappings. Direct device automation has priority over a macro during arrangement playback; the editor identifies this override. Remove that direct envelope if you want the macro to regain control of the parameter. Modes, bypass and tempo-sync switches remain direct configuration choices.

## Learn integration

Actions: `rack-macro-mapped`, `rack-macro-edited`, `effect-parameter-automated`. Suggested checks: a named macro has two mappings; its endpoints differ; one mapping is inverted; moving the macro changes its position without changing stored leaf settings; an automation lane addresses the rack's stable macro key. A comparison step can verify that a direct parameter lane is visibly marked as an override.
