# Recall a rack's macro variations

## What you will make

Two contrasting effect states that you can recall and compare without rebuilding the rack.

1. Start with a rack whose macros already control audible parameters. Set the macro positions for a restrained sound, then enter **Calm** in **Variation name** and choose **Save macro variation**.
2. Move several macros to make a more animated sound. Enter **Lift** and save a second variation. Each variation stores all eight macro positions, including controls you have not yet named.
3. Choose Calm under **Saved variation** and select **Recall variation**. Listen to the mapped parameters return together. Recall Lift and compare the level and character. Use Undo to restore the macro positions before the last recall.
4. Select a saved variation, change **Variation name**, and choose **Rename variation**. Use **Move variation earlier** or **Move variation later** to put your comparison states in a useful order. Remove an unwanted state with **Delete variation**.
5. Save and reopen the project. Recall both states again and check their names, order and sound. You can keep up to 32 variations in each rack.

A variation recalls macro positions in one edit. It keeps the current devices, mappings and automation addresses. If you later change a mapping range, the saved position uses that new range. An enclosing rack's mapped macro or an explicit arrangement envelope can still control a recalled parameter; the mapping and override labels explain the active relationship. Variations do not store device bypass, effect order or a separate automation performance.

## Learn integration

Actions: `rack-variation-saved`, `rack-variation-recalled`. Suggested checks: two named variations exist; each stores eight finite positions; their saved values differ; recall changes the rack's macro positions while device IDs and mapping targets remain stable. Rename, reorder, delete and project round-trip checks cover the management workflow. One recall should correspond to one history edit.
