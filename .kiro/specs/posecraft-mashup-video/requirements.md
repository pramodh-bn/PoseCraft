# Requirements Document

## Introduction

PoseCraft Mashup Video extends the existing browser-only PoseCraft blend test page (spec `posecraft-blend-test-page`, referred to below as "blend-test-page"). The user loads two dance clips, or presses the sample button, and sees a patchwork "Frankenstein" figure dance from clip A into clip B. A beat generated from the dancer's own movement carries the music across the cut, and the user can download a short video of the result.

This spec is new. Its requirements are numbered from 1 within this document. The blend-test-page requirement numbers, task numbers and behaviour are not changed. Where this spec extends blend-test-page behaviour, the text says "blend-test-page Requirement N" or "blend-test-page Requirement N.M".

**Primary user.** The primary user is the aspiring TikTok star: a short-form dance creator who wants to try a transition between two routines in seconds. Choreographers are a secondary user. The owner's answer was "wanna be TikTok stars" (open question 1, answered). No requirement depends on the choice, so the choice affects only the write-up and the demo.

**One working tempo per pair.** The Mashup_App chooses one Working_BPM for the Clip pair automatically from the dancers' movement. Each Clip is scaled to that Working_BPM within 0.85x to 1.15x, and the Generated_Beat plays at the Working_BPM through the whole blend and the cut. No requirement ramps the beat from the tempo of one Clip to the tempo of the other. The owner's answer was "For the tempo the program should be able to identify the ideal beat based on the dance movements." (open question 14, answered, interpretation to be confirmed).

**Stages.** Each requirement title carries its stage and its priority.

- **Cross-cutting (All stages):** Requirements 1 to 11 and Requirement 42.
- **Stage M1, beat alignment:** Requirements 12 to 23, Requirement 47 (GPU extraction) and Requirement 48 (trim long clips).
- **Stage M2, figure styles and comparison view:** Requirements 24 to 26, Requirement 43, Requirement 49 (in-between frames) and Requirement 50 (fuller hands and feet).
- **Stage M3, audio crossfade:** Requirements 27 to 32 and Requirement 44 (Spooky beat).
- **Stage M4, share video:** Requirements 33 to 36, Requirement 45 (recording centred on the cut) and Requirement 46 (record from here).
- **Stage M5, packaging:** Requirements 37 to 41.

**Priority.** Every requirement is tagged Must or Cuttable (cut order n). If time runs short, work is cut in this order:

1. Cut order 1: share video (Stage M4), including Requirements 45 and 46.
2. Cut order 2: placing beat accents on detected movement accents (the plain tempo-driven loop stays).
3. Cut order 3: the comparison view (part of Stage M2).
4. Cut order 4: audio beat detection and the crossfade between clip audio (part of Stage M3). The motion-driven generated beat stays.
5. Cut order 5: faster extraction with the GPU delegate (Requirement 47). The CPU delegate stays.
6. Cut order 6: trimming of long clips before analysis (Requirement 48). Without trimming, the whole clip is analysed, as before.
7. Cut order 7: fuller hands and feet on the Skeleton_Figure (Requirement 50). The simple hand and foot bones of Requirement 43.2 stay. Requirement 49 is Must for tonight's release and is not in the cut order.

**Release plan (owner decisions of 3 December).** The owner decided, in the owner's words: "the sound still doesn't sound spooooky like scary", "And remember I also asked the sound to be a lot more spookier", "for long videos it takes a really long time to process the frames. is there a way to fix that?" and "So, the video download cut the video, say if A is long clip and B is long clip, sometimes only A clip is shown and only last few seconds has B clip, What is needed to make them look uniform?". On the evening of 3 December the owner reported jumpy transitions and chose to draw in-between poses at the display refresh rate (Requirement 49), and asked to see fingers and toes on the skeleton, answered with fuller drawn hands and feet for tonight (Requirement 50). Real finger tracking with RTMW is deferred until after the RTMW spike in `spikes/rtmw.md`. The owner then chose "Live check first, then one release with: [Spooky beat as default (Classic kept), Centre the recording on the cut, GPU for faster frame processing, Add a 'Record from here' button, Trim long clips before analysis (bigger change)]". This reverses the earlier owner answer "Not now" on a spookier sound. Requirements 44 to 48 record these five items. The owner checks the live site for the current release first. All five items then reach `main` in one release before the official close, Friday 4 December 2026, 2:00 PM PT (Requirement 39.5).

The following are never cut and are tagged Must: the motion-based tempo estimate, manual tempo, the generated beat, and the Frankenstein figure. The Frankenstein figure stays available as one of three figure styles after Requirement 43 adds the Skeleton figure.

**Out of scope.** This spec adds no requirements for video diffusion or any GPU video render (the MediaPipe GPU delegate for pose extraction in Requirement 47 is not a video render), FBX export, MP4 export beyond Stage M4, avatars, OpenPose, accounts, a database, a backend, a scorecard, Napster, or the Relate graph-memory work.

**Preconditions already met.** The MIT `LICENSE` file is on `main` of the public repository `pramodh-bn/PoseCraft` and GitHub detects it as MIT. This spec treats that as done and adds no work for it.

**Show-me check.** Each stage ends with a show-me check: a screenshot or short recording and a plain-English note on what was built and what was decided. A stage is not done because tests pass (Requirement 11).

## Glossary

- **Mashup_App**: The PoseCraft browser application after this spec is built. It contains the blend-test-page Test_Page and everything added by this spec.
- **Clip, Pose_Frame, Skeleton, Bone, Blender, Blend_Frame, Transition_Settings, Transition_Window, Cut_Point_Search, Sample_Rate, Follow_Camera, Sample_Button, Sample_Clip_File, Output_Timeline, Detected_Frame, Unfilled_Frame**: These terms have the definitions given in the blend-test-page Glossary.
- **Motion_Tempo_Estimator**: The module that estimates tempo, beat times and accent points of one Clip from the periodic speed of the Skeleton joints.
- **Clip_BPM**: The BPM of one Clip after the Tempo_Source chain, the x2 and /2 toggle and any manual entry for that Clip have been applied. Clip_BPM_A and Clip_BPM_B are the values of Clip A and Clip B.
- **Octave_Alternative**: For a Clip_BPM, the value of 2 times or one half times the Clip_BPM.
- **Candidate_Set**: The set of tempo values that the Working_BPM selection considers. It holds the Clip_BPM of each Clip with a motion estimate or audio Tempo_Source, and the Octave_Alternatives of those values that lie from 60 to 180 BPM. A Clip_BPM with the Tempo_Source "manual" enters the Candidate_Set without Octave_Alternatives, because the user fixed that value.
- **Total_Scaling**: For a candidate Working_BPM, the sum of the absolute values of the natural logarithms of Speed_Scale_A and Speed_Scale_B. A value of 0 means that neither Clip is scaled.
- **Scaling_Tie_Margin**: The largest difference in Total_Scaling that counts as a tie between two candidates. The proposed value is 0.005.
- **Large_Asset_Threshold**: The file size above which a demo video is flagged to the owner instead of being committed. The proposed value is 50 MB.
- **Joint_Speed_Signal**: The per-frame speed, in metres per second at the Sample_Rate, of the hip, knee and wrist joints of a Clip, combined into one signal.
- **Tempo_Estimate**: The result for one Clip: a BPM value, a list of beat times in seconds, a list of accent points, a Tempo_Source and a Confidence.
- **BPM**: Beats per minute.
- **Tempo_Source**: The origin of a Tempo_Estimate. It is one of "motion estimate", "audio", "manual" or "none".
- **Confidence**: A number from 0 to 1 that states how reliable a Tempo_Estimate is. A higher number means more reliable.
- **Low_Confidence_Threshold**: The Confidence value below which a Tempo_Estimate counts as low confidence. The proposed value is 0.5.
- **Accent_Point**: A time in a Clip at which the Joint_Speed_Signal has a local peak or a sharp slowdown that the Motion_Tempo_Estimator marks as a movement accent.
- **Usable_Audio**: An audio track of a Clip's source video that the browser decodes into at least 1 second of samples.
- **Beat_Detector**: The library that detects beats in decoded audio. The choice between `web-audio-beat-detector` and `@audio/beat` is recorded in the design phase (Requirement 21).
- **Working_BPM**: The single BPM value in force for the Clip pair. The Mashup_App selects it from the Candidate_Set by the rule in Requirement 20, or the user sets it by manual override (Requirement 16.7). Both Clips are scaled to the Working_BPM and the Generated_Beat plays at the Working_BPM.
- **Working_BPM_Override**: A Working_BPM that the user entered through the pair-level Tap_Tempo_Button or BPM_Field, which replaces the automatic selection until the user resets it.
- **Tap_Tempo_Button**: The button with which the user sets a manual tempo by tapping.
- **BPM_Field**: The numeric field in which the user types a manual tempo.
- **Beat_Offset**: The user-set shift, in milliseconds, that moves all beat times of one Clip earlier or later.
- **Beat_Phase_Term**: The term of the Cut_Point_Search score that rises when the Transition_Start does not fall on a beat of Clip A or the B_Start does not fall on a beat of Clip B.
- **Pose_Terms**: The part of the Cut_Point_Search score that measures pose difference and movement-speed difference, as defined in blend-test-page Requirement 10.1.
- **Pose_Term_Tolerance**: The largest allowed relative worsening of the Pose_Terms for the beat-aware cut compared with the current cut. The proposed value is 10 percent.
- **Current_Cut**: The Transition_Settings that the Cut_Point_Search proposes without the Beat_Phase_Term, as in blend-test-page Requirement 10.
- **Beat_Aware_Cut**: The Transition_Settings that the Cut_Point_Search proposes with the Beat_Phase_Term.
- **Speed_Scale**: The playback-speed factor of one Clip, equal to the Working_BPM divided by the tempo value of that Clip, where the tempo value is the Clip_BPM or the Octave_Alternative of the Clip_BPM that gives the Speed_Scale closest to 1. Speed_Scale_A and Speed_Scale_B are the values of Clip A and Clip B.
- **Speed_Scale_Range**: The closed range 0.85 to 1.15 for each Speed_Scale.
- **Bar_Boundary_Cut**: A transition whose Transition_Start falls on the first beat of a bar of Clip A and whose B_Start falls on the first beat of a bar of Clip B, with 4 beats per bar.
- **Tempo_Tolerance**: The largest allowed relative difference between the motion-estimate BPM and the hand-counted BPM on the sample pair. The proposed value is 3 percent.
- **Hand_Count**: The tempo of each sample Clip counted by the owner by tapping the beat with the Tap_Tempo_Button for 15 to 20 seconds while the Clip loops, recorded as a BPM per Clip in `.kiro/specs/posecraft-mashup-video/show-me/M1.md`. No Hand_Count has been supplied so far (open question 2).
- **Provisional_Count**: A tempo guess, made by the assistant for a sample Clip at the owner's request, that consists of a Standard_Tempo_Range and a BPM. A Provisional_Count is not a measurement by a person watching the Clip, and it is not a Hand_Count.
- **Standard_Tempo_Range**: One of these ranges of danceable tempo: 85 to 95 BPM (hip-hop and reggaeton), 100 to 110 BPM (afrobeats and trending short-form pop dances), 120 to 130 BPM (house, dance-pop and K-pop, with 128 BPM for EDM), 140 BPM (trap, drill and dubstep, often danced at half-time, 70 BPM), and 160 to 200 BPM (Latin).
- **Nearest_Standard_Tempo**: The Standard_Tempo_Range that the owner picks as the closest match for a sample Clip, recorded next to the Hand_Count. The same term applies to the Standard_Tempo_Range that is nearest to a motion-estimate BPM.
- **Octave_Error**: A motion-estimate BPM that differs from the Hand_Count by a factor of exactly 2 or exactly one half.
- **Frankenstein_Figure**: The stitched patchwork drawing of the Skeleton, with visible seams, stitches and mismatched limb panels.
- **Stick_Figure**: The plain stick-figure drawing defined in blend-test-page Requirement 7.
- **Skeleton_Figure**: The anatomical bone-figure drawing of the Skeleton, drawn procedurally on the canvas, with a skull, a spine of vertebrae, a ribcage, a pelvis, arm and leg bones and simple hand and foot bones (Requirement 43). It is the default Figure_Style.
- **Figure_Style**: One of the three drawing styles of a figure: the Skeleton_Figure, the Frankenstein_Figure or the Stick_Figure.
- **Figure_Style_Toggle**: The control that cycles through the three Figure_Styles in the order Skeleton_Figure, Frankenstein_Figure, Stick_Figure, and then back to the Skeleton_Figure.
- **Depth_Cue**: The drawing effect that makes a Bone that lies further from the camera appear thinner and darker and that draws that Bone before nearer Bones, using the world z of its joints (Requirement 43.9). A smaller world z means a joint nearer to the camera.
- **Smoothed_Depth**: The world z of a joint, relative to the pelvis, averaged over a window of 5 consecutive frames of the same view and clamped to the Depth_Range.
- **Depth_Range**: The range of minus 0.5 to plus 0.5 metres of world z relative to the pelvis, to which the Smoothed_Depth is clamped. The proposed value is 0.5 metres.
- **Depth_Thickness_Range**: The range of the Bone line-width multiplier of the Depth_Cue, from 0.6 for the furthest Bone to 1.0 for the nearest Bone.
- **Depth_Darkening_Range**: The range of the Bone darkening of the Depth_Cue, from 0 percent for the nearest Bone to 40 percent for the furthest Bone.
- **Max_Depth_Cue_Step**: The largest change of the Depth_Cue thickness multiplier of one Bone between two consecutive frames, 0.1.
- **Median_Hip_Y**: The median of the normalised y value of the Hip_Screen_Position over all frames of one view that are not Unfilled_Frames. For the A view it covers Clip A, for the B view Clip B, and for the blend view the Blend_Frames of the Output_Timeline.
- **Hip_Bounce**: The difference between the y value of the Hip_Screen_Position of a frame and the Median_Hip_Y.
- **Comparison_View**: The view that plays the same Clip pair as a hard cut, as a plain interpolation and as a Beat_Aware_Cut, side by side.
- **Hard_Cut**: The output that plays Clip A up to the Transition_Start and then Clip B from the B_Start, with no blending.
- **Plain_Interpolation**: The output produced by the Blender with the Current_Cut Transition_Settings and no tempo scaling.
- **Master_Control**: The single play, pause and scrub control that drives all views of the Comparison_View.
- **Audio_Source**: The origin of the sound: "clip audio", "uploaded track" or "generated beat".
- **Generated_Beat**: A drum loop synthesised in the browser with the Web Audio API at the Working_BPM, in the active Beat_Style: the Classic_Beat (kick, clap and hi-hat) or the Spooky_Beat (Requirement 44).
- **Backing_Beat_Tolerance**: The largest allowed relative difference between the BPM at which the Generated_Beat plays and the Working_BPM. The proposed value is 1 percent.
- **Crossfade**: The equal-power transition in which the gain of the A audio (gainA) falls from 1 to 0 and the gain of the B audio (gainB) rises from 0 to 1 across the Transition_Window, with gainA squared plus gainB squared between 0.9 and 1.1 throughout (Requirement 30.4). Both audio tracks play at their own Speed_Scale, so that both are at the Working_BPM at the cut.
- **Beat_Jump**: A time shift between the beat grid before the cut and the beat grid after the cut larger than Beat_Jump_Tolerance.
- **Beat_Jump_Tolerance**: The largest allowed beat-grid shift at the cut. The proposed value is 30 milliseconds.
- **Recorder**: The module that records the canvas and the audio with `MediaRecorder`.
- **Recording**: The downloadable file that the Recorder produces.
- **Max_Recording_Length**: The longest allowed Recording, 20 seconds.
- **Show_Me_Check**: The deliverable of one stage: a screenshot or short recording and a plain-English note on what was built and what was decided.
- **Show_Me_Folder**: The folder `.kiro/specs/posecraft-mashup-video/show-me`.
- **Judged_App**: The deployed Mashup_App at the public GitHub Pages URL that is judged, which stays unchanged and free to test through 29 January 2027.
- **Release_Tag**: The git tag `v1.0.0` that marks the submission.
- **Existing_Network_Test**: The existing test or check that verifies that no network request carries video data or landmark data, as required by blend-test-page Requirement 2.2.
- **Beat_Style**: The sound style of the Generated_Beat: Spooky (default) or Classic.
- **Classic_Beat**: The current Generated_Beat loop of kick, clap and hi-hat, unchanged by this spec.
- **Spooky_Beat**: The Generated_Beat style defined in Requirement 44, synthesised from oscillators and generated noise only.
- **Drone_Chord_Pattern**: The cycle of minor chords that the drone of the Spooky_Beat plays: A minor, D minor, A minor, E minor, each held for 2 bars, which gives an 8-bar cycle (proposed, open question 19). A bar has 4 beats at the Working_BPM.
- **Beat_Peak_Limit**: The highest allowed peak level of the Generated_Beat, minus 1 dBFS (proposed).
- **Record_Window**: The span of the Output_Timeline that a Recording covers, with a start time and an end time. Requirement 45 defines the Record_Window of the record control and Requirement 46 defines the Record_Window of the Record_From_Here control.
- **Record_From_Here**: The control that records from the current playback position (Requirement 46).
- **Minimum_Recording_Length**: The shortest Record_Window that Record_From_Here accepts, 1 second (proposed).
- **GPU_Delegate**: The MediaPipe delegate that runs pose extraction on the graphics processor.
- **CPU_Delegate**: The MediaPipe delegate that runs pose extraction on the main processor, which is the delegate used before this spec.
- **GPU_Tolerance**: The largest allowed landmark difference between GPU_Delegate and CPU_Delegate extraction of the same video: a mean 2D difference of 0.01 and a 95th-percentile 2D difference of 0.03 in normalised image coordinates, and a mean world-coordinate difference of 0.03 metres (proposed, open question 21).
- **Analysis_Length**: The longest part of one video that the Mashup_App extracts, analyses and plays, 15 seconds (proposed, open question 16).
- **Minimum_Clip_Length**: The shortest video that the Mashup_App accepts, 3 seconds (proposed, open question 17).
- **Trim_Window**: The span of a source video that is kept when the video is longer than the Analysis_Length: the last Analysis_Length of Clip A or the first Analysis_Length of Clip B.
- **Trimmed_Clip**: A Clip that holds only the Trim_Window of its source video. In every requirement of this spec, "Clip" means the Trimmed_Clip when trimming applies. The time 0 of a Trimmed_Clip is the start of its Trim_Window.
- **Bone_Direction, Bone_Length, Hip_Screen_Position, Drawing_Area, Keep_Inside_Margin**: These terms have the definitions given in the blend-test-page Glossary and the blend-test-page requirements that use them.
- **Playback_Time**: The exact playback position of the Output_Timeline in seconds, taken from the playback clock, which is not rounded to a Pose_Frame.
- **Display_Refresh_Rate**: The rate at which the browser calls the draw callback (`requestAnimationFrame`) on the user's display, for example 60 Hz or 120 Hz.
- **Neighbour_Frames**: The two Pose_Frames of one view whose times are the nearest at or before and at or after the Playback_Time. The lower Neighbour_Frame is the one at or before, and the upper is the one at or after.
- **Interpolation_Fraction**: The share of the time between the two Neighbour_Frames that has passed at the Playback_Time, from 0 (at the lower frame) to 1 (at the upper frame).
- **Interpolated_Pose**: The pose drawn at a Playback_Time that lies between two Pose_Frames, built by the rules of Requirement 49.2.
- **Frame_Readout**: The on-screen display of the current frame number.
- **Draw_Budget**: The longest allowed time for drawing all visible views once per refresh, 8 milliseconds on the owner's machine (proposed, open question 25).
- **Recording_Frame_Rate**: The frame rate at which the Recorder captures the canvas, 60 frames per second (Requirement 49.9).
- **Hand_Figure**: The drawn hand of the Skeleton_Figure of Requirement 50: a palm and five fingers. **Foot_Figure**: The drawn foot of the Skeleton_Figure: the arch bones and five toes.
- **Drawn_Detail**: Hand, finger, foot and toe shapes that the Mashup_App draws from the wrist, elbow, ankle, heel and toe points, and that no tracker measures.

## Requirements

## Cross-cutting (All stages)

### Requirement 1: Browser-only static site (All stages, Must)

**User Story:** As a user, I want everything to run in my browser, so that no server holds my clips.

#### Acceptance Criteria

1. THE Mashup_App SHALL run entirely in the browser as a static site.
2. THE Mashup_App SHALL need no server process, no account and no database.
3. THE Mashup_App SHALL start locally with `npm start` and build with `npm run build`, as in blend-test-page Requirement 1.

### Requirement 2: No network request carries video, audio or landmark data (All stages, Must)

**User Story:** As a dancer, I want my video, audio and pose data to stay on my device, so that nothing about my footage is shared.

#### Acceptance Criteria

1. THE Mashup_App SHALL send no network request that carries video data, audio data or landmark data, which extends blend-test-page Requirement 2.2 to audio data.
2. THE Mashup_App SHALL read selected audio files and videos through local object URLs and not upload them.
3. THE Existing_Network_Test SHALL keep passing after each stage.
4. THE Existing_Network_Test SHALL also check that no request carries audio data when an audio file is loaded, an audio track is decoded, a Generated_Beat plays or a Recording is made.

### Requirement 3: One-click sample dancers (All stages, Must)

**User Story:** As a visitor, I want to try the app with one click, so that I can see a result without owning dance videos.

#### Acceptance Criteria

1. WHEN the user presses the Sample_Button, THE Mashup_App SHALL load the sample pair, estimate the tempo of both Clips, propose a Beat_Aware_Cut and start the Generated_Beat as the Audio_Source without any further input.
2. THE Mashup_App SHALL use the Generated_Beat as the Audio_Source for the sample pair, because the Sample_Clip_Files hold pose data only and the sample pair has no clip audio.
3. THE Mashup_App SHALL keep the sample flow of blend-test-page Requirement 16 working.
4. WHEN the sample pair loads, THE Mashup_App SHALL select the Working_BPM from the motion estimates of both sample Clips and SHALL display the Working_BPM, the Clip_BPM of each Clip and the Confidence of each Tempo_Estimate, without needing a Hand_Count.

### Requirement 4: No copyrighted music (All stages, Must)

**User Story:** As the owner, I want no copyrighted music in the project, so that the repository, demo and samples are safe to publish.

#### Acceptance Criteria

1. THE repository SHALL contain no copyrighted music, no audio sample taken from a recording and no vocal recording.
2. THE Mashup_App SHALL ship only audio that the Web Audio API synthesises in the browser, or audio that the user selects locally.
3. WHERE the owner supplies audio that the owner owns, THE repository SHALL record the owner's confirmation of ownership next to that file.

### Requirement 5: Keyboard operation and visible failure messages (All stages, Must)

**User Story:** As a user, I want to operate every control by keyboard and to see a message for every failure, so that I always know what happened.

#### Acceptance Criteria

1. THE Mashup_App SHALL make every control added by this spec operable by keyboard, with a visible focus indicator and an accessible name.
2. IF an audio track cannot be decoded, THEN THE Mashup_App SHALL display a message that names the Clip and the file.
3. IF a selected file has an unsupported format, THEN THE Mashup_App SHALL display a message that names the file and the formats that the Mashup_App supports.
4. IF the Recorder fails during a Recording, THEN THE Mashup_App SHALL display a message that states the cause reported by the browser.
5. IF the Web Audio API fails to start, THEN THE Mashup_App SHALL display a message that states the cause reported by the browser.
6. THE Mashup_App SHALL show each failure message until the user dismisses the message or starts a new action.

### Requirement 6: Judged app stays unchanged through 29 January 2027 (All stages, Must)

**User Story:** As the owner, I want the judged app to stay unchanged and free to test, so that judging sees the submitted version.

#### Acceptance Criteria

1. THE Deploy_Workflow of blend-test-page Requirement 17 SHALL deploy the Judged_App from the `main` branch only.
2. WHILE the date is on or before 29 January 2027, THE Deploy_Workflow SHALL NOT deploy any commit made after the Release_Tag to the Judged_App URL.
3. WHILE the date is on or before 29 January 2027, THE Judged_App SHALL need no login, no payment and no API key.
4. WHERE work continues after the Release_Tag, THE project SHALL keep that work in a different repository or on a different branch, and SHALL publish it at a different URL from the Judged_App.
5. THE Deploy_Workflow configuration SHALL contain no trigger that deploys a branch other than `main` to the Judged_App URL.

### Requirement 7: `.kiro` at the repository root (All stages, Must)

**User Story:** As the owner, I want the `.kiro` folder at the repository root and tracked, so that the spec work is visible to reviewers.

#### Acceptance Criteria

1. THE repository SHALL keep the `.kiro` folder at the repository root.
2. THE `.gitignore` file SHALL contain no entry that matches `.kiro` or any file inside `.kiro`.
3. THE repository SHALL store this spec in `.kiro/specs/posecraft-mashup-video`.
4. THE tracking rule of Requirement 42 SHALL list no exclusion that matches `.kiro` or any file inside `.kiro`.

### Requirement 8: Existing acceptance checks keep passing (All stages, Must)

**User Story:** As a developer, I want the existing blend guarantees to hold after every stage, so that new features cause no regression.

#### Acceptance Criteria

1. WHEN the Blender receives one Clip as both Clip A and Clip B with matching cut points and both Speed_Scale values are 1, THE Blender SHALL produce Blend_Frames equal to the matching Clip A frames within Identity_Tolerance, as in blend-test-page Requirement 13.1.
2. THE Blender SHALL keep the Bone_Length of every Bone in every Blend_Frame within Length_Tolerance of its Reference_Length, as in blend-test-page Requirement 12.1, including when a Speed_Scale differs from 1.
3. THE Mashup_App SHALL keep the behaviour of blend-test-page Requirements 1 to 10, 16 and 17 unchanged, except where this spec states an extension.
4. THE Mashup_App SHALL keep the requirement and task numbers of blend-test-page unchanged.

### Requirement 9: Tempo source stated for every Clip (All stages, Must)

**User Story:** As a user, I want to see where each tempo came from, so that I can judge whether to trust the beat.

#### Acceptance Criteria

1. THE Mashup_App SHALL display for every loaded Clip the Tempo_Source, the Clip_BPM and the Confidence, and SHALL display for the Clip pair the Working_BPM and whether the Working_BPM was selected automatically or set by Working_BPM_Override.
2. WHEN the Tempo_Source is "motion estimate", THE Mashup_App SHALL label the Clip_BPM as an estimate.
3. WHEN the Tempo_Source is "none", THE Mashup_App SHALL display that no beat term is applied and that the Current_Cut is kept.
4. WHEN the user changes the Tempo_Source, the x2 and /2 toggle, the BPM_Field, the Tap_Tempo_Button result or the Beat_Offset, THE Mashup_App SHALL update the displayed values, including the Working_BPM, within 200 milliseconds.

### Requirement 10: Tempo scaling stays inside the range (All stages, Must)

**User Story:** As a user, I want neither clip to be sped up or slowed down beyond a natural range, so that the dancer does not look unnatural.

#### Acceptance Criteria

1. THE Mashup_App SHALL apply to each Clip only a Speed_Scale inside the Speed_Scale_Range, that is from 0.85 to 1.15.
2. IF a Speed_Scale computed from the Working_BPM lies outside the Speed_Scale_Range, THEN THE Mashup_App SHALL apply a Speed_Scale of 1 to both Clips and SHALL display the warning stated in Requirement 20.
3. THE Mashup_App SHALL use the same Speed_Scale_Range for the playback rate of the clip audio and the uploaded track (Requirement 30).

### Requirement 11: Show-me check at the end of every stage (All stages, Must)

**User Story:** As the owner, I want a recorded show-me check for each stage, so that I see what was built and what was decided before the next stage starts.

#### Acceptance Criteria

1. WHEN a stage M1, M2, M3, M4 or M5 is finished, THE project SHALL store a Show_Me_Check for that stage in the Show_Me_Folder as `M1.md`, `M2.md`, `M3.md`, `M4.md` or `M5.md`.
2. THE Show_Me_Check file SHALL contain a link to a screenshot or a short recording of the stage, and a plain-English note that states what was built and what was decided.
3. THE project SHALL NOT mark a stage as done on the basis of passing tests alone, and SHALL mark a stage as done only after the owner has seen the matching Show_Me_Check.
4. THE project SHALL NOT commit a Show_Me_Check recording that contains copyrighted music or a user's private footage.

## Stage M1: Beat alignment

### Requirement 12: Motion-based tempo estimate (Stage M1, Must)

**User Story:** As a user, I want a tempo estimated from the dancer's movement, so that every clip gets a beat even without audio.

#### Acceptance Criteria

1. WHEN a Clip is built, THE Motion_Tempo_Estimator SHALL compute the Joint_Speed_Signal from the hip, knee and wrist joints of the Clip.
2. THE Motion_Tempo_Estimator SHALL find the dominant periodicity of the Joint_Speed_Signal and SHALL produce a Tempo_Estimate with a BPM between 60 and 180.
3. THE Motion_Tempo_Estimator SHALL produce beat times and Accent_Points for the Clip together with the BPM.
4. THE Motion_Tempo_Estimator SHALL produce a Confidence between 0 and 1 for every Tempo_Estimate.
5. THE Motion_Tempo_Estimator SHALL ignore Unfilled_Frames when computing the Joint_Speed_Signal.
6. WHEN the Motion_Tempo_Estimator receives the same Clip twice, THE Motion_Tempo_Estimator SHALL return the same Tempo_Estimate.
7. THE Mashup_App SHALL set the Tempo_Source of the Tempo_Estimate to "motion estimate".
8. THE Motion_Tempo_Estimator SHALL derive every beat time from the Clip's own movement or from the user's manual entry, and SHALL NOT use an invented tempo that contradicts the dancer.
9. THE Motion_Tempo_Estimator SHALL run without blocking user input for longer than 100 milliseconds.

### Requirement 13: Tempo source chain (Stage M1, Must)

**User Story:** As a user, I want a clear order of tempo sources with fallbacks, so that every clip ends up with a stated tempo or an honest "none".

#### Acceptance Criteria

1. THE Mashup_App SHALL choose the Tempo_Source for each Clip in this order: first the motion estimate, second audio, third manual tempo, fourth none.
2. THE Mashup_App SHALL use the motion estimate as the default Tempo_Source.
3. WHERE the Clip has Usable_Audio and the user selects audio as the Tempo_Source, THE Mashup_App SHALL use the audio Tempo_Estimate for that Clip.
4. IF the Confidence of the motion estimate is below the Low_Confidence_Threshold and the Clip has Usable_Audio, THEN THE Mashup_App SHALL use the audio Tempo_Estimate for that Clip.
5. IF the Confidence of the motion estimate is below the Low_Confidence_Threshold and the Clip has no Usable_Audio, THEN THE Mashup_App SHALL display a low-confidence message and SHALL offer the manual tempo controls.
6. WHEN the user enters a manual tempo for a Clip through the Tap_Tempo_Button or the BPM_Field of that Clip, THE Mashup_App SHALL set the Tempo_Source of that Clip to "manual".
7. IF no source gives a Tempo_Estimate for a Clip, THEN THE Mashup_App SHALL set the Tempo_Source to "none", SHALL apply no Beat_Phase_Term and SHALL keep the Current_Cut.
8. WHEN the Tempo_Source is "none" for either Clip, THE Mashup_App SHALL display that the current cut is kept and that no beat term is applied.
9. WHILE the Tempo_Source is "none" for exactly one Clip, THE Mashup_App SHALL use the Clip_BPM of the other Clip as the Working_BPM, SHALL apply a Speed_Scale of 1 to both Clips and SHALL display that the Working_BPM comes from one Clip only.
10. WHILE the Tempo_Source is "none" for both Clips, THE Mashup_App SHALL have no Working_BPM unless the user sets a Working_BPM_Override.

### Requirement 14: Audio beat detection (Stage M1, Cuttable cut order 4)

**User Story:** As a user with clips that have music, I want the beat detected from the clip audio, so that the cut can follow the real music.

#### Acceptance Criteria

1. WHERE a Clip has Usable_Audio, THE Mashup_App SHALL decode the audio track of that Clip in the browser and SHALL run the Beat_Detector on the decoded samples.
2. WHEN the Beat_Detector finishes, THE Mashup_App SHALL produce a Tempo_Estimate with a BPM, beat times, a Confidence and the Tempo_Source "audio".
3. THE Mashup_App SHALL keep all audio samples in the browser, as stated in Requirement 2.
4. IF the Beat_Detector returns no BPM, THEN THE Mashup_App SHALL fall through to the next Tempo_Source in the order of Requirement 13.1 and SHALL display a message that names the Clip.

### Requirement 15: Separate audio file for an undecodable clip track (Stage M1, Cuttable cut order 4)

**User Story:** As a user whose clip audio cannot be decoded, I want to supply a separate audio file, so that I can still get an audio-based tempo.

#### Acceptance Criteria

1. IF the audio track of a Clip cannot be decoded, THEN THE Mashup_App SHALL display the message required by Requirement 5.2 and SHALL offer a file input for a separate audio file for that Clip.
2. WHEN the user selects a separate audio file for a Clip and the file decodes, THE Mashup_App SHALL run the Beat_Detector on that file and SHALL use the result as the audio Tempo_Estimate for that Clip.
3. IF the user selects no separate audio file, or the separate audio file cannot be decoded, THEN THE Mashup_App SHALL fall back to the motion estimate for that Clip.

### Requirement 16: Manual tempo (Stage M1, Must)

**User Story:** As a user, I want to set the tempo myself, so that I can correct or replace an estimate.

#### Acceptance Criteria

1. THE Mashup_App SHALL provide a Tap_Tempo_Button and a BPM_Field for each Clip.
2. WHEN the user presses the Tap_Tempo_Button of a Clip at least 4 times, THE Mashup_App SHALL set the Clip_BPM of that Clip to 60 divided by the mean interval in seconds between the taps, rounded to one decimal place.
3. WHEN the user does not press a Tap_Tempo_Button for 3 seconds, THE Mashup_App SHALL reset the tap sequence of that button.
4. WHEN the user enters a value in the BPM_Field of a Clip, THE Mashup_App SHALL set the Clip_BPM of that Clip to that value.
5. IF the user enters a BPM value below 40 or above 240 or a value that is not a number, THEN THE Mashup_App SHALL reject the value and SHALL display a message that names the field and the allowed range.
6. WHEN the user sets a manual tempo and no beat times exist for the Clip, THE Mashup_App SHALL generate a regular beat grid at the Clip_BPM that starts at the first Accent_Point of the Clip, or at time 0 when the Clip has no Accent_Point.
7. THE Mashup_App SHALL provide a pair-level Tap_Tempo_Button and a pair-level BPM_Field, and WHEN the user sets a value through either control, THE Mashup_App SHALL use that value as the Working_BPM_Override in place of the automatic selection, applying the same 4-tap rule, 3-second reset and 40 to 240 range as criteria 2, 3 and 5.
8. THE Mashup_App SHALL provide a control that removes the Working_BPM_Override and returns to the automatic selection of Requirement 20.
9. WHILE a Working_BPM_Override is in force, THE Mashup_App SHALL scale each Clip to the Working_BPM_Override under the rules of Requirement 10 and Requirement 20.3, and SHALL display that the Working_BPM was set by the user.

### Requirement 17: Half-time and double-time toggle (Stage M1, Must)

**User Story:** As a user, I want to double or halve the estimated tempo, so that I can fix a half-time or double-time error.

#### Acceptance Criteria

1. THE Mashup_App SHALL provide an x2 control and a /2 control for each Clip.
2. WHEN the user presses the x2 control, THE Mashup_App SHALL multiply the Clip_BPM of that Clip by 2.
3. WHEN the user presses the /2 control, THE Mashup_App SHALL divide the Clip_BPM of that Clip by 2.
4. IF the result of the x2 or /2 control lies outside 40 to 240 BPM, THEN THE Mashup_App SHALL keep the previous Clip_BPM and SHALL display a message that states the allowed range.
5. WHEN the user presses the x2 control and then the /2 control, THE Mashup_App SHALL return the Clip_BPM to its earlier value.
6. WHEN the Clip_BPM of a Clip changes through the x2 or /2 control, THE Mashup_App SHALL run the Working_BPM selection of Requirement 20 again, unless a Working_BPM_Override is in force.
7. WHILE a Working_BPM_Override is in force, THE x2 and /2 controls of the pair-level BPM_Field SHALL multiply or divide the Working_BPM_Override by 2 under criterion 4.

### Requirement 18: Manual beat offset (Stage M1, Must)

**User Story:** As a user, I want to shift the beat grid, so that the beats line up with the visible dance movement.

#### Acceptance Criteria

1. THE Mashup_App SHALL provide a Beat_Offset control for each Clip, with a range of minus 500 to plus 500 milliseconds and steps of 10 milliseconds.
2. WHEN the user changes the Beat_Offset of a Clip, THE Mashup_App SHALL shift every beat time of that Clip by the Beat_Offset.
3. WHEN the Beat_Offset of a Clip changes, THE Mashup_App SHALL recompute the Beat_Phase_Term of the Cut_Point_Search and SHALL update the Beat_Aware_Cut.
4. THE Mashup_App SHALL provide a control that resets the Beat_Offset to 0.

### Requirement 19: Beat-phase term in the cut-point score (Stage M1, Must)

**User Story:** As a user, I want the suggested cut to land on a beat, so that the transition feels rhythmic.

#### Acceptance Criteria

1. WHEN both Clips have a Tempo_Source other than "none", THE Cut_Point_Search SHALL add the Beat_Phase_Term to the difference score of blend-test-page Requirement 10.1.
2. THE Beat_Phase_Term SHALL equal 0 for a pair when the Transition_Start lies on a beat time of Clip A and the B_Start lies on a beat time of Clip B, and SHALL rise with the distance to the nearest beat for each of the two.
3. THE Cut_Point_Search SHALL keep the Fit_Constraint, the unfilled-frame rule and the transition-length bounds of blend-test-page Requirement 10 for every pair that it proposes.
4. THE Cut_Point_Search SHALL propose a Beat_Aware_Cut whose Pose_Terms are no more than the Pose_Term_Tolerance above the Pose_Terms of the Current_Cut.
5. IF no pair meets criterion 4, THEN THE Cut_Point_Search SHALL propose the Current_Cut and SHALL display a message that the beat term was not applied because it worsened the pose match.
6. WHEN the user presses the restore control of blend-test-page Requirement 10.15, THE Mashup_App SHALL reset the Transition_Settings to the Beat_Aware_Cut when one exists, and to the Current_Cut otherwise.
7. THE Mashup_App SHALL display the Beat_Phase_Term value and the Pose_Terms of the proposed cut.

### Requirement 20: Working BPM selection, clip scaling and bar-boundary cut (Stage M1, Must)

**User Story:** As a user, I want the program to pick the best shared beat from both dancers' movement and scale both clips to it, so that the beats stay aligned across the cut without either dancer looking unnatural.

#### Acceptance Criteria

1. WHEN both Clips have a Clip_BPM and no Working_BPM_Override is in force, THE Mashup_App SHALL build the Candidate_Set from the Clip_BPM values and their Octave_Alternatives within 60 to 180 BPM, and SHALL compute for each candidate the Speed_Scale_A, the Speed_Scale_B and the Total_Scaling.
2. THE Mashup_App SHALL select as the Working_BPM the candidate whose Speed_Scale_A and Speed_Scale_B both lie inside the Speed_Scale_Range and whose Total_Scaling is the smallest.
3. IF no candidate has both Speed_Scale values inside the Speed_Scale_Range, or a Working_BPM_Override gives a Speed_Scale outside the Speed_Scale_Range, THEN THE Mashup_App SHALL display a warning that states the computed Speed_Scale values and the allowed range, SHALL apply a Speed_Scale of 1 to both Clips, SHALL offer a Bar_Boundary_Cut and SHALL use as the Working_BPM the Working_BPM_Override when one is in force, and otherwise the Clip_BPM of the Clip with the higher Confidence.
4. WHEN the user accepts the offered Bar_Boundary_Cut, THE Cut_Point_Search SHALL set the Transition_Start and the B_Start to bar boundaries of the two Clips and SHALL keep the Fit_Constraint.
5. WHEN a Speed_Scale other than 1 is applied, THE Blender SHALL resample the scaled Clip at the Sample_Rate so that the Output_Timeline keeps a constant frame rate.
6. THE Blender SHALL apply each Speed_Scale to the hip velocity of its Clip as well as to the joint directions, so that the hip travel stays consistent with the playback speed.
7. WHEN two or more candidates have a Total_Scaling that differs by no more than the Scaling_Tie_Margin, THE Mashup_App SHALL select the candidate that derives from the Clip_BPM of the Clip with the higher Confidence, and SHALL select the candidate that derives from Clip A when the two Confidence values are equal.
8. WHILE the Working_BPM is selected, THE Mashup_App SHALL play Clip A at the Speed_Scale_A from its start and Clip B at the Speed_Scale_B from the B_Start, and SHALL place beat times and Accent_Points of each Clip on the Output_Timeline through the Speed_Scale of that Clip.
9. THE Mashup_App SHALL select the Working_BPM from the Tempo_Estimates, the manual entries and the x2 and /2 states of the two Clips only, and SHALL NOT use a BPM that derives from neither Clip nor from the user.
10. WHEN the Working_BPM is selected, THE Mashup_App SHALL display the Working_BPM, the Speed_Scale_A, the Speed_Scale_B, the Total_Scaling and the Clip whose tempo the Working_BPM derives from.
11. WHEN a Clip_BPM, a Tempo_Source, a Working_BPM_Override or a Beat_Offset changes, THE Mashup_App SHALL repeat the selection and update the displayed values within 200 milliseconds.
12. WHEN the Mashup_App selects the Working_BPM from a Candidate_Set, THE Mashup_App SHALL give the same Working_BPM for the same two Tempo_Estimates (selection is deterministic).
13. IF the sample pair reaches the fallback of criterion 3, THEN THE Mashup_App SHALL display a message that states that the tempos of the sample pair cannot be matched within the Speed_Scale_Range of 0.85 to 1.15, SHALL display the warning and the Bar_Boundary_Cut offer of criterion 3, and SHALL state which Clip_BPM the Generated_Beat uses as the Working_BPM and the reason for that choice (the Clip with the higher Confidence, or the Working_BPM_Override).
14. IF the sample pair reaches the fallback of criterion 3, THEN THE M1 Show_Me_Check SHALL record the same explanation as criterion 13, the Clip_BPM and Confidence of both sample Clips, and the owner's decision "keep the rule", which leaves the selection rule of criteria 1 to 7 unchanged.
### Requirement 21: Beat-detection library decision recorded (Stage M1, Cuttable cut order 4)

**User Story:** As the owner, I want the library choice and its reason recorded, so that the decision is traceable in the write-up.

#### Acceptance Criteria

1. WHEN the design phase begins, THE project SHALL run a spike that compares `web-audio-beat-detector` and `@audio/beat` on the sample clips and on at least 2 clips that have audio.
2. THE project SHALL record in `design.md` the library that was chosen, the results of the spike and the reason for the choice.
3. THE project SHALL record the motion-estimate method chosen after a spike on the sample clips, together with the reason, in `design.md`.
4. WHERE audio beat detection is cut (cut order 4), THE project SHALL record in `design.md` that no Beat_Detector library was added.

### Requirement 22: Beat-aware cut compared with the current cut (Stage M1, Must)

**User Story:** As the owner, I want evidence that the beat-aware cut is better, so that it is the default only when it earns that place.

#### Acceptance Criteria

1. THE project SHALL compare the Beat_Aware_Cut with the Current_Cut on at least 3 Clip pairs, one of which is the sample pair.
2. THE project SHALL record in the M1 Show_Me_Check, for each pair, the Transition_Settings of both cuts, the Beat_Phase_Term and the Pose_Terms of both cuts, and the judgement of which cut looks and sounds better.
3. WHERE the Beat_Aware_Cut is judged better on at least 2 of the 3 pairs, THE Mashup_App SHALL use the Beat_Aware_Cut as the default proposal.
4. WHERE the Beat_Aware_Cut is judged better on fewer than 2 of the 3 pairs, THE Mashup_App SHALL use the Current_Cut as the default proposal and SHALL offer the Beat_Aware_Cut as an option.

### Requirement 23: Tempo accuracy on the sample pair (Stage M1, Must)

**User Story:** As the owner, I want the motion estimate checked against a hand count, so that the tempo can be trusted on the demo.

#### Acceptance Criteria

1. WHEN the owner supplies a Hand_Count for a sample Clip, THE project SHALL record in `.kiro/specs/posecraft-mashup-video/show-me/M1.md` for that Clip the method used (tap count with the Tap_Tempo_Button over 15 to 20 seconds of the looping Clip), the BPM, the Nearest_Standard_Tempo with its Standard_Tempo_Range, and the date of the count, and SHALL record the BPM in an appendix of this spec.
2. WHEN a Hand_Count exists for a sample Clip and the Motion_Tempo_Estimator runs on that Clip, THE Motion_Tempo_Estimator SHALL produce a BPM within the Tempo_Tolerance of the Hand_Count of that Clip.
3. WHEN a Hand_Count exists for both sample Clips, THE project SHALL include an automated test that runs the Motion_Tempo_Estimator on both sample Clip files and checks criterion 2.
4. IF the BPM is an Octave_Error against the Hand_Count, THEN THE project SHALL report the result as an Octave_Error and not as a pass, and SHALL report whether the x2 or /2 control corrects the result.
5. FOR ALL pairs of Clips with a Clip_BPM inside 60 to 180, THE Mashup_App SHALL select a Working_BPM equal to that Clip_BPM and both Speed_Scale values equal to 1 when the two Clip_BPM values are equal (identity property of the selection).
6. THE M1 Show_Me_Check SHALL record that no Hand_Count has been supplied for as long as that is the case, and SHALL show the estimated BPM and the Confidence of each sample Clip.
7. WHERE the owner has supplied no Hand_Count for a sample Clip, THE project SHALL accept a Provisional_Count for that Clip in place of the Hand_Count for the M1 acceptance check of criteria 2 and 3, under criteria 10 to 13, and Stage M1 SHALL NOT be blocked by the absence of a Hand_Count.
8. FOR ALL pairs of Clips with a Clip_BPM inside 40 to 240, every Speed_Scale that THE Mashup_App applies SHALL lie inside the Speed_Scale_Range (range property of the selection).
9. WHEN a Hand_Count or a Provisional_Count and a Nearest_Standard_Tempo exist for a sample Clip, THE M1 Show_Me_Check SHALL label which of the two it is and SHALL show for that Clip the estimated BPM next to the Standard_Tempo_Range nearest to the estimate, and SHALL state whether the estimate lies in the same Standard_Tempo_Range as the owner's Nearest_Standard_Tempo.
10. WHERE a Provisional_Count is used, THE M1 Show_Me_Check SHALL label the Provisional_Count as provisional, SHALL state the evidence on which the Provisional_Count was based (for example the results of the motion-analysis spike and any other clue, such as the visible step cadence of the Clip when known), SHALL state that a count derived from the same motion analysis is not an independent check of the Motion_Tempo_Estimator, and SHALL record the owner's delegation verbatim: "hand counts you guess the standard counts".
11. THE M1 Show_Me_Check SHALL report the result "estimate agrees with provisional guess (not independent)" separately from the result "estimate agrees with owner hand count", and SHALL NOT count a Provisional_Count as a pass of the independent tolerance check of criteria 2 and 3.
12. THE project SHALL NOT present a Provisional_Count as a Hand_Count or as a measured value, and SHALL record the BPM and the Standard_Tempo_Range of a Provisional_Count only in `show-me/M1.md` and not in this document.
13. WHEN the owner later supplies a Hand_Count and a Nearest_Standard_Tempo for a sample Clip, THE project SHALL replace the Provisional_Count of that Clip in the M1 Show_Me_Check with the Hand_Count, SHALL run the independent check of criteria 2 and 3, and SHALL block no other work on that check.

## Stage M2: Frankenstein figure and comparison view

### Requirement 24: Stitched patchwork Frankenstein figure (Stage M2, Must)

**User Story:** As a user, I want the dancer drawn as a stitched patchwork figure, so that the blend looks like a creature assembled from two dancers.

#### Acceptance Criteria

1. THE Mashup_App SHALL draw the Frankenstein_Figure on the canvas from the same Skeleton joint data that the Stick_Figure uses, without new pose data.
2. THE Frankenstein_Figure SHALL show a visible seam and a row of stitches at every joint where two Bones meet.
3. THE Frankenstein_Figure SHALL draw the limb panels of the left and right limbs in different fill patterns or colours, so that the limbs look mismatched.
4. THE Mashup_App SHALL provide a Figure_Style_Toggle that cycles through the three Figure_Styles (Requirement 43.4 to 43.5).
5. WHEN the user presses the Figure_Style_Toggle, THE Mashup_App SHALL redraw all views at the current playback position within 100 milliseconds.
6. THE Frankenstein_Figure SHALL follow the same Follow_Camera, Drawing_Scale and Keep_Inside_Margin rules as the Stick_Figure in blend-test-page Requirement 7, with the vertical Follow_Camera position of Requirement 43.10 in place of blend-test-page Requirement 7.17.
7. WHILE the playback position lies inside the Transition_Window, THE Frankenstein_Figure of the blend view SHALL draw the panels of each Bone in the pattern of Clip A when the Blend_Weight is below 0.5 and in the pattern of Clip B when the Blend_Weight is 0.5 or above.
8. THE Mashup_App SHALL keep the Frankenstein_Figure available as a Figure_Style at all times, and SHALL set the Skeleton_Figure and not the Frankenstein_Figure as the default Figure_Style (Requirement 43.4).

### Requirement 25: Original figure design (Stage M2, Must)

**User Story:** As the owner, I want an original generic patchwork design, so that the figure does not copy any studio's film character.

#### Acceptance Criteria

1. THE Frankenstein_Figure SHALL use a generic stitched patchwork style and SHALL NOT reproduce the look of any studio's film character.
2. THE Frankenstein_Figure SHALL draw a rounded head and SHALL NOT draw a flat-topped head.
3. THE Frankenstein_Figure SHALL draw no bolts on the neck.
4. THE Show_Me_Check of Stage M2 SHALL state the design decisions that make the figure original.

### Requirement 26: Three-way comparison view (Stage M2, Cuttable cut order 3)

**User Story:** As a user, I want to see the same pair as a hard cut, a plain interpolation and a beat-aware blend, so that I can judge the effect of the beat.

#### Acceptance Criteria

1. THE Mashup_App SHALL provide a Comparison_View that plays the same Clip pair as a Hard_Cut, as a Plain_Interpolation and as a Beat_Aware_Cut blend.
2. THE Comparison_View SHALL label each of the three views with its name.
3. THE Comparison_View SHALL provide one Master_Control with play, pause and a scrub control that drives all three views.
4. WHEN the user presses play, THE Comparison_View SHALL advance all three views at the Sample_Rate from the same playback time.
5. WHEN the user moves the scrub control, THE Comparison_View SHALL show the frame that matches the same playback time in all three views, with a difference of at most 1 frame between views.
6. THE Comparison_View SHALL handle views of different lengths by holding the last frame of a shorter view until the longest view ends.
7. WHEN the longest view reaches its last frame, THE Comparison_View SHALL pause all three views.
8. WHERE the Tempo_Source of either Clip is "none", THE Comparison_View SHALL show the Beat_Aware_Cut view with the Current_Cut Transition_Settings and SHALL label it as having no beat term.

## Stage M3: Audio crossfade

### Requirement 27: Audio source options (Stage M3, Must)

**User Story:** As a user, I want to pick the audio source, so that I decide what the mashup sounds like.

#### Acceptance Criteria

1. THE Mashup_App SHALL offer three Audio_Source options: the clips' own audio, an uploaded track and the Generated_Beat.
2. THE Mashup_App SHALL let the user pick exactly one Audio_Source at a time.
3. THE Mashup_App SHALL set the Generated_Beat as the default Audio_Source for the sample pair and for any Clip pair in which a Clip has no Usable_Audio.
4. WHERE the Audio_Source is "clip audio" and the Cuttable cut order 4 work has been cut, THE Mashup_App SHALL hide the clips' own audio and uploaded track options and SHALL offer only the Generated_Beat.
5. WHEN the user changes the Audio_Source during playback, THE Mashup_App SHALL stop the previous source and start the new source at the current playback position within 200 milliseconds.
6. THE Mashup_App SHALL display the active Audio_Source.
7. IF the user selects "clip audio" and either Clip has no Usable_Audio, THEN THE Mashup_App SHALL display a message that names the Clip and SHALL keep the previous Audio_Source.

### Requirement 28: Generated backing beat (Stage M3, Must)

**User Story:** As a user, I want a simple generated beat that follows the dancer's tempo, so that I hear a rhythm without supplying music.

#### Acceptance Criteria

1. THE Generated_Beat SHALL consist of a drum loop synthesised in the browser with the Web Audio API: a kick, a clap and a hi-hat in the Classic_Beat, or the sounds listed in Requirement 44 in the Spooky_Beat.
2. THE Generated_Beat SHALL use no audio samples, no recordings and no vocals.
3. THE Generated_Beat SHALL play at the Working_BPM through the whole Output_Timeline, with a difference from the Working_BPM of at most the Backing_Beat_Tolerance.
4. THE Generated_Beat SHALL take its tempo from the Working_BPM, which derives from the motion estimates, the audio estimates or the manual entries of the user, and SHALL NOT take its tempo from any external track.
5. THE Mashup_App SHALL describe the Generated_Beat as a basic drum loop in the Classic_Beat and as a generated spooky drum loop with a drone in the Spooky_Beat, and SHALL NOT describe the Generated_Beat as music production, a song or a full mix.
6. THE repository SHALL contain no audio file that the Generated_Beat loads at run time.
7. WHILE the Output_Timeline plays, THE Generated_Beat SHALL start its first kick on the first beat time of Clip A at or after output time 0, placed on the Output_Timeline through the Speed_Scale_A and shifted by the Beat_Offset of Clip A.
8. WHEN the user pauses playback, THE Generated_Beat SHALL stop within 100 milliseconds, and WHEN the user presses play, THE Generated_Beat SHALL resume in phase with the playback position.
9. IF no Working_BPM exists, THEN THE Mashup_App SHALL start no Generated_Beat and SHALL display a message that asks the user to set a tempo through the controls of Requirement 16, so that the Generated_Beat never plays an invented tempo.

### Requirement 29: Beat accents on movement accents (Stage M3, Cuttable cut order 2)

**User Story:** As a user, I want kick hits placed on the dancer's movement accents, so that the beat feels tied to the moves.

#### Acceptance Criteria

1. WHERE accent placement is enabled, THE Generated_Beat SHALL place additional kick hits at the Accent_Points that are not on a regular beat, taken from Clip A before the Transition_Window and from Clip B after the Transition_Window, and positioned on the Output_Timeline through the Speed_Scale of the Clip.
2. WHERE accent placement is enabled, THE Generated_Beat SHALL place each such kick hit within 50 milliseconds of its Accent_Point.
3. THE Mashup_App SHALL provide a control that turns accent placement on and off.
4. WHERE accent placement is cut (cut order 2), THE Generated_Beat SHALL play the plain tempo-driven loop of Requirement 28.

### Requirement 30: Clip audio and uploaded track crossfade (Stage M3, Cuttable cut order 4)

**User Story:** As a user with music in my clips, I want the audio to crossfade from A to B at the transition, so that the music moves across the cut.

#### Acceptance Criteria

1. WHERE the Audio_Source is "clip audio", THE Mashup_App SHALL play the audio of Clip A before the Transition_Window, perform the Crossfade across the Transition_Window and play the audio of Clip B after the Transition_Window.
2. WHERE the Audio_Source is "uploaded track", THE Mashup_App SHALL accept one uploaded audio file for Clip A and one for Clip B, and SHALL apply the same playback and Crossfade as for clip audio.
3. THE Mashup_App SHALL play the Clip A audio at the Speed_Scale_A and the Clip B audio at the Speed_Scale_B of Requirement 20 from the B_Start, so that both audio tracks are at the Working_BPM at the cut.
4. THE Crossfade SHALL be an equal-power crossfade: gainA SHALL equal 1 and gainB SHALL equal 0 at the start of the Transition_Window, gainA SHALL equal 0 and gainB SHALL equal 1 at the end, and the combined power (gainA squared plus gainB squared) SHALL stay between 0.9 and 1.1 at every frame of the Transition_Window. The owner's decision was "relax the requirement", which replaces the earlier bound on the sum of the two gains.
5. IF a Speed_Scale lies outside the Speed_Scale_Range, THEN THE Mashup_App SHALL play the Clip A audio and the Clip B audio at a Speed_Scale of 1.

### Requirement 31: Generated beat holds the working BPM through the cut (Stage M3, Must)

**User Story:** As a user, I want the generated beat to keep one steady tempo through the blend and the cut, so that the cut sounds smooth and the dance stays on the beat.

#### Acceptance Criteria

1. WHERE the Audio_Source is the Generated_Beat, THE Generated_Beat SHALL play at the Working_BPM before the Transition_Window, inside the Transition_Window and after the Transition_Window.
2. THE Generated_Beat SHALL apply no tempo ramp inside the Transition_Window, because each Clip is already scaled to the Working_BPM by Requirement 20.
3. IF a Speed_Scale lies outside the Speed_Scale_Range, THEN THE Generated_Beat SHALL play at the Working_BPM that Requirement 20.3 states, through the whole Output_Timeline.
4. WHEN the Working_BPM changes during playback, THE Generated_Beat SHALL play the next beat at the new Working_BPM, in phase with the playback position.
5. WHILE the Audio_Source is the Generated_Beat, THE Mashup_App SHALL display the Working_BPM at which the Generated_Beat plays.
### Requirement 32: No beat jump at the cut (Stage M3, Must)

**User Story:** As a listener, I want to hear no jump in the beat at the cut, so that the mashup sounds continuous.

#### Acceptance Criteria

1. WHEN the sample pair plays with the Generated_Beat, THE Mashup_App SHALL produce no Beat_Jump at the cut, with the time between the last beat before the Transition_Window end and the first beat after it equal to the beat interval at the Working_BPM within the Beat_Jump_Tolerance.
2. WHEN a Clip pair plays with the clips' own audio, THE Mashup_App SHALL produce no Beat_Jump at the cut within the Beat_Jump_Tolerance, where the Beat_Offset values and the Speed_Scale values of both Clips are applied.
3. THE project SHALL include an automated test that schedules the Generated_Beat events for the sample pair and checks criterion 1 on the scheduled event times, once for each Beat_Style (Requirement 44.10).
4. THE M3 Show_Me_Check SHALL record a listening judgement of the cut for both the Generated_Beat and a clip-audio source, as the brief requires.

## Stage M4: Share video

### Requirement 33: Record the mashup to a downloadable clip (Stage M4, Cuttable cut order 1)

**User Story:** As a user, I want to download a short video of the mashup, so that I can share it.

#### Acceptance Criteria

1. THE Mashup_App SHALL provide a record control that records the blend view canvas together with the active Audio_Source into one Recording with `MediaRecorder`.
2. WHEN the user presses the record control, THE Recorder SHALL play the Output_Timeline from the start of the Record_Window of Requirement 45 and SHALL record until the end of the Record_Window. This amends the earlier criterion that recording starts from frame 0; the Record_Window starts at frame 0 only when Requirement 45.2 or 45.1 gives a start of 0.
3. THE Recorder SHALL stop recording at the end of the Record_Window, which lies at most the Max_Recording_Length of 20 seconds after the start of the Record_Window.
4. WHILE the Recorder records, THE Mashup_App SHALL display a progress indicator that shows the elapsed time and the Max_Recording_Length.
5. WHEN the Recording is complete, THE Mashup_App SHALL provide a download link for the Recording.
6. THE Mashup_App SHALL keep the Recording in the browser and SHALL NOT upload the Recording, as required by Requirement 2.
7. WHEN the user presses a cancel control during recording, THE Recorder SHALL stop and discard the Recording.
8. IF the Recorder fails during recording, THEN THE Mashup_App SHALL display the message required by Requirement 5.4 and SHALL leave playback usable.
9. WHEN the user starts a recording, THE Mashup_App SHALL disable the controls that change the Transition_Settings and the recording-format picker until the recording ends.

### Requirement 34: Report the recording format (Stage M4, Cuttable cut order 1)

**User Story:** As a user, I want to know which file format I get, so that I can choose where to share it.

#### Acceptance Criteria

1. WHEN the Recording is complete, THE Mashup_App SHALL display the container format that the browser produced, that is WebM or MP4.
2. THE Mashup_App SHALL determine which of WebM and MP4 the browser can record by querying `MediaRecorder.isTypeSupported`.
3. THE Mashup_App SHALL name the downloaded file with an extension that matches the container format.
4. WHERE the browser can record both WebM and MP4, THE Mashup_App SHALL let the user choose the format before recording starts, with WebM as the default.
5. WHERE the browser can record both WebM and MP4, THE Mashup_App SHALL display a note that MP4 is the better choice for uploading to TikTok or playing on an iPhone.
6. WHERE the browser can record only one of WebM and MP4, THE Mashup_App SHALL use that format and SHALL display which format it is.
7. WHEN the Recording is complete, THE Mashup_App SHALL report the container format that the Recorder produced, and IF the produced container differs from the format chosen under criterion 4 or used under criterion 6, THEN THE Mashup_App SHALL report both the chosen format and the produced format and SHALL name the downloaded file with the extension of the produced format.

### Requirement 35: Hide recording when unsupported (Stage M4, Cuttable cut order 1)

**User Story:** As a user on an unsupported browser, I want a clear statement that recording is unavailable, so that I do not click a dead button.

#### Acceptance Criteria

1. IF the browser does not support `MediaRecorder` or canvas capture, THEN THE Mashup_App SHALL hide the record control and SHALL display a message that recording is not supported in this browser.
2. IF the browser supports neither WebM nor MP4 recording, THEN THE Mashup_App SHALL hide the record control and SHALL display a message that names the missing formats.

### Requirement 36: Recording contains video and audio (Stage M4, Cuttable cut order 1)

**User Story:** As a user, I want the recorded clip to have both picture and sound, so that I can share it as it was.

#### Acceptance Criteria

1. THE Recording SHALL contain one video track and one audio track.
2. THE Recording SHALL have a duration within 0.5 seconds of the length of the Record_Window.
3. WHEN the Recording is complete, THE Mashup_App SHALL verify that the Recording has a video track and an audio track by three browser-observable checks: the recorded file loads in a video element with a videoWidth above 0, the duration of the file is within 0.5 seconds of the recorded length, and the audio of the file decodes successfully, and SHALL display a message that names the failed check when a check fails, and IF the browser cannot run these checks, THEN THE Mashup_App SHALL display a message that the check could not run instead of reporting a missing track.
4. THE M4 Show_Me_Check SHALL record that the Recording plays with video and audio in a clean browser profile.
## Stage M5: Packaging

### Requirement 37: README (Stage M5, Must)

**User Story:** As a reviewer, I want a README with setup steps, so that I can run the project myself.

#### Acceptance Criteria

1. THE README SHALL list the setup steps `npm install`, `npm run fetch-model` and `npm start`, in that order.
2. THE README SHALL contain a short note on how Kiro was used in this project.
3. THE README SHALL state the working GitHub Pages URL of the Judged_App.
4. THE README SHALL state that the project uses the MIT licence.
5. THE README SHALL state that the project runs in the browser and that no video, audio or landmark data leaves the device.

### Requirement 38: Working GitHub Pages URL (Stage M5, Must)

**User Story:** As a reviewer, I want a public URL that works, so that I can try the app without installing anything.

#### Acceptance Criteria

1. THE Judged_App SHALL be reachable at the public GitHub Pages URL.
2. THE project SHALL check the Judged_App in a clean browser profile and SHALL record the result in the M5 Show_Me_Check.
3. WHEN the Judged_App is opened in a clean browser profile, THE Sample_Button SHALL load the sample pair and play the blend with the Generated_Beat.
4. THE Judged_App SHALL serve the model file, the WebAssembly files and the Sample_Clip_Files from the same origin, as in blend-test-page Requirement 17.11.

### Requirement 39: Merge to main and tag the submission (Stage M5, Must)

**User Story:** As the owner, I want the submission on `main` with a tag, so that reviewers see the exact submitted version.

#### Acceptance Criteria

1. THE project SHALL merge the stage work into `dev` and then `dev` into `main` by pull request, as in blend-test-page Requirement 17.14.
2. WHEN the merge into `main` is complete, THE project SHALL create the Release_Tag, named `v1.0.0`, on the merge commit.
3. THE project SHALL create the Release_Tag no later than the official close, Friday 4 December 2026, 2:00 PM PT.
4. THE project SHALL make no change to `main` after the official close.
5. THE project SHALL merge Requirements 44, 45, 46, 47 and 48 into `main` together as one release before the official close, and only after the owner has checked the live site of the current release.
6. IF the Release_Tag `v1.0.0` already exists when the release of criterion 5 is merged, THEN THE project SHALL create the Release_Tag of that release under the next free patch version and SHALL report the tag name to the owner (open question 24).

### Requirement 40: Close task 8 of the existing spec (Stage M5, Must)

**User Story:** As the owner, I want the open checkpoint of the existing spec closed, so that the earlier work is complete.

#### Acceptance Criteria

1. WHEN the Judged_App is checked as stated in Requirement 38, THE project SHALL mark task 8 (the "page works" checkpoint) of `.kiro/specs/posecraft-blend-test-page/tasks.md` as done.
2. THE project SHALL change no other task, no requirement number and no requirement text of blend-test-page.
3. THE project SHALL keep Stage 2 of blend-test-page (Requirements 11 to 15, task 9) optional.

### Requirement 41: Submission materials (Stage M5, Must)

**User Story:** As the owner, I want the submission materials checked at the end, so that nothing required is missing.

#### Acceptance Criteria

1. THE public repository SHALL show the MIT licence in the GitHub About panel, which is already met and which this spec only re-checks.
2. THE repository SHALL contain `.kiro` at the root, as stated in Requirement 7.
3. THE M5 Show_Me_Check SHALL list the public app URL, the public repository URL, the Release_Tag, the location of the description and the Kiro write-up, and the location of the demo video.

## Additional cross-cutting requirements

### Requirement 42: Everything is tracked in the repository except the named exclusions (All stages, Must)

**User Story:** As the owner, I want every project file committed by default except the files I name, so that the repository holds the full record and my own videos stay private.

#### Acceptance Criteria

1. THE repository SHALL track every project file by default, including `PRODUCT-BRIEF.md`, `KICKOFF.md`, the notebooks, the spec files in `.kiro`, the Show_Me_Check notes, the README, write-up drafts, the sample JSON files and any demo asset that the owner produces.
2. THE `.gitignore` file SHALL exclude only these paths: `clips/` (the owner's own video files), `node_modules`, `dist`, the downloaded MediaPipe model and WebAssembly files under `public/mediapipe/`, `.env` and `.env.*` files, `*.log` files and `.DS_Store`.
3. WHEN `git check-ignore` runs on `clips/` and on a file inside `clips/`, THE `.gitignore` file SHALL report both as ignored.
4. WHEN `git check-ignore` runs on `.kiro`, on `.kiro/specs/posecraft-mashup-video/requirements.md`, on `PRODUCT-BRIEF.md`, on `KICKOFF.md`, on `notebooks/`, on `public/samples/a.json`, on `README.md` and on `.github/workflows/deploy.yml`, THE `.gitignore` file SHALL report none of them as ignored.
5. THE repository SHALL contain no tracked file under `clips/`, which `git ls-files clips` SHALL confirm by returning no output.
6. THE project SHALL include an automated check that runs the `git check-ignore` queries of criteria 3 and 4 and the `git ls-files` query of criterion 5, and SHALL run that check after each stage.
7. IF a demo video that the owner produces is larger than the Large_Asset_Threshold of 50 MB, THEN THE project SHALL flag the file to the owner and SHALL NOT commit the file until the owner confirms (stated assumption that the owner may change).
8. THE project SHALL NOT commit any of the owner's own video files, and the rule of Requirement 11.4 on private footage and copyrighted music SHALL still apply to every committed recording.

## Stage M2 addendum: Skeleton figure style, depth cue and bounce

### Requirement 43: Skeleton figure style, depth cue and hip bounce (Stage M2, Must)

**User Story:** As a user, I want an anatomical skeleton figure with a sense of depth and the dancer's own bounce, so that the direction the dancer faces and the lift of the knees are visible, and the figure looks striking.

**Reason (recorded decision).** The Clip B diagnosis (`.kiro/specs/posecraft-mashup-video/show-me/B-diagnosis.png`) found that the turn collapsed to a side-on view with no cue for the facing direction, and that the knee lifts and the bounce of the running man were flattened. A depth cue and a bounce-preserving Follow_Camera address both findings. The owner decided on 3 December, in the owner's words: "Is it possible to put an actual skeleton there", "that would be really spooky", and then chose "Add Skeleton as a third style, default" together with "Also do the depth cue (fix 1)" and "Also keep the bounce in Follow camera (fix 2)".

**Deviation from blend-test-page.** Criterion 10 replaces the fixed vertical pelvis position of blend-test-page Requirement 7.17 (pelvis at 50 percent of the Drawing_Area height) for the Mashup_App. The blend-test-page spec is not edited, and criterion 10 is the only place where this deviation is stated.

#### Acceptance Criteria

1. THE Mashup_App SHALL draw the Skeleton_Figure procedurally on the canvas from the same Skeleton joint data that the Stick_Figure uses, without new pose data.
2. THE Skeleton_Figure SHALL consist of a skull with eye sockets and a jaw, a spine of separate vertebrae, a ribcage, a pelvis, arm bones and leg bones with knobbed joint ends, and hands and feet drawn as simple bone shapes.
3. THE Skeleton_Figure SHALL use no image asset, no copied artwork and no likeness of any studio character, and THE Show_Me_Check of Stage M2 SHALL state the design decisions that make the Skeleton_Figure original and generic.
4. THE Mashup_App SHALL set the Skeleton_Figure as the default Figure_Style when the page loads.
5. WHEN the user presses the Figure_Style_Toggle, THE Mashup_App SHALL change the Figure_Style to the next one in the order Skeleton_Figure, Frankenstein_Figure, Stick_Figure, and from the Stick_Figure back to the Skeleton_Figure.
6. THE Figure_Style_Toggle SHALL be operable by keyboard, SHALL have a visible focus indicator, and SHALL display the name of the Figure_Style that is currently shown.
7. WHEN the user presses the Figure_Style_Toggle, THE Mashup_App SHALL redraw the A view, the B view, the blend view and every view of the Comparison_View in the same Figure_Style at the current playback position, within 100 milliseconds, without changing the playback state, the playback position, the Transition_Settings or the Audio_Source.
8. THE Skeleton_Figure SHALL keep every part of the drawing, including skull, vertebrae, ribcage, hands and feet, inside the Drawing_Area under the Keep_Inside_Margin of blend-test-page Requirement 7, by the same keep-inside rule as the Stick_Figure.
9. WHILE a view is drawn in any of the three Figure_Styles, THE Mashup_App SHALL apply the Depth_Cue by these rules: draw Bones in order from the largest to the smallest Smoothed_Depth of the Bone (mean of its two joints) so that nearer Bones are drawn on top, with ties broken by the Bone order of the Skeleton; scale the line width of each Bone by a multiplier inside the Depth_Thickness_Range that falls linearly as the Smoothed_Depth rises across the Depth_Range; and darken the colour of each Bone by an amount inside the Depth_Darkening_Range that rises linearly as the Smoothed_Depth rises across the Depth_Range.
10. WHILE Follow_Camera is on, THE Mashup_App SHALL place the pelvis of each figure at the horizontal centre of the Drawing_Area and at a vertical position equal to 50 percent of the Drawing_Area height plus the Hip_Bounce times the Drawing_Area height, in the A view, the B view and the blend view, so that the figure stays horizontally centred while the vertical position follows the hip bounce of the clip around the 50 percent line.
11. WHILE Follow_Camera is on, THE Mashup_App SHALL keep every joint inside the Drawing_Area under the Keep_Inside_Margin after the Hip_Bounce is applied.
12. WHILE Follow_Camera is off, THE Mashup_App SHALL draw each figure as blend-test-page Requirement 7.11 states.
13. THE Mashup_App SHALL compute the Median_Hip_Y once for each view when the Clips, the Transition_Settings or the Speed_Scale values change, and SHALL use that value for every frame of the view.
14. THE Depth_Cue SHALL change no x position and no y position of any joint, so that the drawn projection of every joint is the same with and without the Depth_Cue.
15. THE Depth_Cue SHALL be deterministic: THE Mashup_App SHALL produce the same draw order, line widths and colours for the same Pose_Frames and the same Figure_Style on every run.
16. THE Depth_Cue SHALL keep every Smoothed_Depth inside the Depth_Range and SHALL change the thickness multiplier of a Bone by no more than the Max_Depth_Cue_Step between two consecutive frames of one view.
17. IF a frame of the Smoothed_Depth window is an Unfilled_Frame, THEN THE Mashup_App SHALL leave that frame out of the Smoothed_Depth average and SHALL average the remaining frames of the window.
18. THE Figure_Style, the Depth_Cue and the Hip_Bounce placement SHALL change no Pose_Frame, no Blend_Frame, no output of the Blender, no Tempo_Estimate, no Working_BPM, no Speed_Scale and no Cut_Point_Search result, because they affect drawing only.
19. THE Mashup_App SHALL keep the Frankenstein_Figure of Requirements 24 and 25 unchanged except for the Depth_Cue of criterion 9 and the vertical position of criterion 10.
## Stage M3 addendum: Spooky beat

### Requirement 44: Spooky beat style (Stage M3, Must)

**User Story:** As a user, I want the generated beat to sound dark and scary, so that the mashup has a spooky mood.

**Reason (recorded decision).** The owner said "the sound still doesn't sound spooooky like scary" and "And remember I also asked the sound to be a lot more spookier". The owner chose "Spooky beat as default (Classic kept)". This requirement amends Requirement 28.1 and 28.5 to allow the Spooky_Beat, and changes no other part of Requirement 28.

#### Acceptance Criteria

1. THE Mashup_App SHALL provide a Beat_Style choice with the options Spooky and Classic, operable by keyboard, with a visible focus indicator, an accessible name and a display of the active Beat_Style.
2. WHEN the page loads, THE Mashup_App SHALL set the Beat_Style to Spooky.
3. WHERE the Beat_Style is Classic, THE Generated_Beat SHALL play the Classic_Beat with the same sounds and the same scheduled events as before this requirement was added.
4. WHERE the Beat_Style is Spooky, THE Generated_Beat SHALL play a kick synthesised by a sine oscillator whose pitch falls from 120 Hz to 45 Hz and whose level decays over 0.5 seconds, as a deep booming kick (values proposed, open question 20).
5. WHERE the Beat_Style is Spooky, THE Generated_Beat SHALL play a clap of band-pass filtered generated noise, with a repeat at half a beat later at 40 percent of the level, and with a reverb whose impulse response is generated noise with a decaying tail of 1.5 seconds (values proposed, open question 20).
6. WHERE the Beat_Style is Spooky, THE Generated_Beat SHALL play a hi-hat of high-pass filtered generated noise ticks or bone-like clicks, sent to no reverb and no repeat.
7. WHERE the Beat_Style is Spooky, THE Generated_Beat SHALL play a low dark drone from oscillators that follows the Drone_Chord_Pattern, holds each chord without retriggering across the bars of that chord, and changes chord at a bar start without a gap in the sound.
8. WHERE the Beat_Style is Spooky, THE Generated_Beat SHALL play an eerie bell of two sine oscillators detuned by 12 cents with a pitch wobble of plus or minus 20 cents at 5 Hz, at the start of every 4th bar, on the root of the current chord two octaves above the drone root (values proposed, open question 19).
9. WHERE the Beat_Style is Spooky, THE Generated_Beat SHALL play kick, clap and hi-hat events at the same times as the matching Classic_Beat events, within 1 millisecond, and SHALL play at the Working_BPM within the Backing_Beat_Tolerance.
10. WHERE the Beat_Style is Spooky, THE Mashup_App SHALL produce no Beat_Jump at the cut under Requirement 32.1, and the automated test of Requirement 32.3 SHALL check the scheduled events of the Spooky_Beat as well as of the Classic_Beat.
11. THE Spooky_Beat SHALL use only oscillators and generated noise, and SHALL use no audio sample, no recording, no vocal, no existing melody and no audio file loaded at run time; the Drone_Chord_Pattern and the bell notes SHALL be chord tones of the current chord.
12. THE volume control, the mute control, the accent kicks of Requirement 29 and the Recording of Requirements 33 to 36 SHALL apply to both Beat_Styles, and the accent kicks of the Spooky_Beat SHALL use the Spooky kick sound.
13. WHEN an offline render of 16 bars of the Spooky_Beat at the sample-pair Working_BPM is analysed, THE Spooky_Beat SHALL have a peak level at or below the Beat_Peak_Limit.
14. WHEN the user pauses playback, THE Generated_Beat SHALL silence every voice of the active Beat_Style, including the drone, the reverb tail and the repeat, within 100 milliseconds.
15. WHEN the user changes the Beat_Style during playback, THE Mashup_App SHALL stop the previous style and start the new style in phase with the playback position within 200 milliseconds.
16. FOR ALL Working_BPM values, THE Spooky_Beat SHALL schedule the same event times and pitches on every run, with the noise generated from a fixed seed.
17. THE Mashup_App SHALL describe the Spooky_Beat as a generated spooky drum loop with a drone, and SHALL NOT describe the Spooky_Beat as music production, a song or a full mix.
18. THE M3 Show_Me_Check SHALL record the owner's listening judgement of the Spooky_Beat against the Classic_Beat, including whether the owner judges the Spooky_Beat to sound scary.
19. IF no Working_BPM exists, THEN THE Mashup_App SHALL start no Spooky_Beat, under Requirement 28.9.

## Stage M4 addendum: Recording window

### Requirement 45: Recording centred on the cut (Stage M4, Cuttable cut order 1)

**User Story:** As a user with long clips, I want the recording to show both clips around the transition, so that the video does not show only Clip A with a few seconds of Clip B.

**Reason (recorded decision).** The owner reported that a recording of long clips showed only Clip A and the last few seconds of Clip B. The owner chose "Centre the recording on the cut". This requirement amends Requirement 33.2, 33.3 and 36.2.

#### Acceptance Criteria

1. WHEN the Output_Timeline is longer than the Max_Recording_Length, THE Mashup_App SHALL set the start of the Record_Window of the record control to the larger of 0 and the output time of the Transition_Start minus half of the Max_Recording_Length, and SHALL set the end to the smaller of the start plus the Max_Recording_Length and the end of the Output_Timeline.
2. WHEN the Output_Timeline is not longer than the Max_Recording_Length, THE Mashup_App SHALL set the Record_Window of the record control to the whole Output_Timeline from frame 0.
3. WHEN the user opens the page with a Clip pair, THE Mashup_App SHALL show the Record_Window of the record control on the scrub bar before recording, with its start time and end time, and the seconds of the Record_Window before the Transition_Start and after the Transition_Window.
4. WHEN a Clip, a Transition_Setting, a Speed_Scale or a Trim_Window changes, THE Mashup_App SHALL update the displayed Record_Window within 200 milliseconds.
5. WHEN the user presses the record control, THE Recorder SHALL play and record exactly the Record_Window, with the Generated_Beat or the clip audio in phase with the playback position (Requirement 28.8).
6. FOR ALL Output_Timelines longer than the Max_Recording_Length whose Transition_Start lies at least half of the Max_Recording_Length after the start and at least half of the Max_Recording_Length before the end, THE Record_Window SHALL hold 10 seconds before the Transition_Start and 10 seconds after the Transition_Start, within 1 frame.
7. IF the Transition_Start lies less than half of the Max_Recording_Length after the start of the Output_Timeline, THEN THE Mashup_App SHALL start the Record_Window at 0 and SHALL display the shorter share of Clip A in the Record_Window under criterion 3.
8. IF the end of the Output_Timeline lies less than half of the Max_Recording_Length after the Transition_Start, THEN THE Mashup_App SHALL end the Record_Window at the end of the Output_Timeline and SHALL display the shorter share of Clip B in the Record_Window under criterion 3.

### Requirement 46: Record from here (Stage M4, Cuttable cut order 1)

**User Story:** As a user, I want to record from the playback position I choose, so that I can capture exactly the moment I like.

**Reason (recorded decision).** The owner chose "Add a 'Record from here' button".

#### Acceptance Criteria

1. THE Mashup_App SHALL provide a Record_From_Here control next to the record control, operable by keyboard, with a visible focus indicator and an accessible name.
2. WHEN the user presses the Record_From_Here control, THE Recorder SHALL set the start of the Record_Window to the current playback position and the end to the smaller of the start plus the Max_Recording_Length and the end of the Output_Timeline, and SHALL record that Record_Window.
3. WHILE no Recording is in progress, THE Mashup_App SHALL show the Record_From_Here Record_Window on the scrub bar, updated at the playback position within 200 milliseconds of each change.
4. IF the Record_Window of Record_From_Here is shorter than the Minimum_Recording_Length, THEN THE Mashup_App SHALL disable the Record_From_Here control and SHALL display a message that states the Minimum_Recording_Length.
5. THE Record_From_Here control SHALL follow the progress indicator (Requirement 33.4), the download link (Requirement 33.5), the cancel control (Requirement 33.7), the failure handling (Requirements 33.8 and 5.4), the format choice and report (Requirement 34), the unsupported-browser rule (Requirement 35) and the checks of video and audio (Requirement 36) of the record control.
6. WHEN a Recording starts through either control, THE Mashup_App SHALL disable the controls that change the Transition_Settings, the recording-format picker, the record control and the Record_From_Here control until the recording ends, under Requirement 33.9.

## Stage M1 addendum: Extraction speed

### Requirement 47: Faster extraction with the GPU delegate (Stage M1, Cuttable cut order 5)

**User Story:** As a user, I want pose extraction to run on the graphics processor, so that a clip finishes sooner.

**Reason (recorded decision).** The owner asked "is there a way to fix that?" about slow frame processing of long videos and chose "GPU for faster frame processing". This requirement extends the extraction behaviour of blend-test-page and leaves blend-test-page requirement numbers unchanged (Requirement 8.3).

#### Acceptance Criteria

1. WHEN pose extraction starts, THE Pose_Extractor SHALL request the GPU_Delegate.
2. IF the GPU_Delegate fails to initialise, THEN THE Pose_Extractor SHALL start the CPU_Delegate and SHALL continue the extraction without further user input.
3. WHEN extraction starts, THE Mashup_App SHALL display which delegate is in use, and WHEN the Pose_Extractor falls back to the CPU_Delegate, THE Mashup_App SHALL display that fallback and the cause reported by the browser.
4. WHEN the same video is extracted with the GPU_Delegate and with the CPU_Delegate, THE Pose_Extractor SHALL produce landmarks that differ by no more than the GPU_Tolerance, and the Motion_Tempo_Estimator SHALL produce BPM values that differ by no more than the Tempo_Tolerance.
5. THE M1 Show_Me_Check SHALL record the result of criterion 4 and the extraction time of the same clip with each delegate, measured on the owner's machine; the owner's videos stay uncommitted (Requirement 42).
6. THE Mashup_App SHALL NOT re-export the sample pose files `public/samples/a.json` and `public/samples/b.json`, and the Sample_Button flow SHALL read them as before.
7. THE GPU_Delegate SHALL load its files from the same origin as the model and the WebAssembly files, and SHALL send no request that carries video data or landmark data (Requirement 2).

## Stage M1 addendum: Clip trimming

### Requirement 48: Trim long clips before analysis (Stage M1, Cuttable cut order 6)

**User Story:** As a user with long videos, I want only the part around the cut to be analysed, so that processing finishes quickly and the output stays uniform.

**Reason (recorded decision).** The owner chose "Trim long clips before analysis (bigger change)". This requirement extends the loading and extraction behaviour of blend-test-page and leaves blend-test-page requirement numbers unchanged (Requirement 8.3).

#### Acceptance Criteria

1. WHEN Clip A is longer than the Analysis_Length, THE Mashup_App SHALL set the Trim_Window of Clip A to the last Analysis_Length of the source video.
2. WHEN Clip B is longer than the Analysis_Length, THE Mashup_App SHALL set the Trim_Window of Clip B to the first Analysis_Length of the source video.
3. WHEN a Clip is not longer than the Analysis_Length, THE Mashup_App SHALL use the whole source video as the Clip.
4. THE Pose_Extractor SHALL extract only frames inside the Trim_Window, which gives at most the Analysis_Length times the Sample_Rate plus 1 extracted frames per Clip.
5. THE Mashup_App SHALL run the Motion_Tempo_Estimator, the audio beat detection (Requirements 14 and 15), the Cut_Point_Search with the Fit_Constraint, the Blender, the Comparison_View, the audio playback and the Recording on the Trimmed_Clip only.
6. WHEN a Clip is loaded, THE Mashup_App SHALL display within 200 milliseconds for each Clip either that the Clip was trimmed, with the start and end seconds of the Trim_Window and the length of the source video, or that no trimming applied.
7. IF a source video is shorter than the Minimum_Clip_Length, or shorter than any larger minimum that blend-test-page requires, THEN THE Mashup_App SHALL reject the video, SHALL display a message that names the file and the minimum length, and SHALL keep the previous Clip.
8. THE Mashup_App SHALL use the fixed Trim_Window of criteria 1 and 2, and a manual choice of the Trim_Window is out of scope for this release (open question 18).
9. WHEN the sample pair loads, THE Mashup_App SHALL apply no trimming, because the sample Clips of 7.3 seconds and 9.1 seconds are shorter than the Analysis_Length, and SHALL give the same results as before this requirement.
10. THE Output_Timeline of a trimmed pair SHALL be at most 2 times the Analysis_Length divided by 0.85 long, which is the Analysis_Length of each Clip at the lowest Speed_Scale of the Speed_Scale_Range, and Requirement 45 SHALL centre the Record_Window of at most 20 seconds on the Transition_Start within that Output_Timeline.
11. THE M1 Show_Me_Check SHALL record the extraction time of one source video longer than the Analysis_Length with and without trimming, measured on the owner's machine.

## Stage M2 addendum: Smooth playback and fuller hands and feet

### Requirement 49: In-between frames at the display refresh rate (Stage M2, Must for tonight's release)

**User Story:** As a user, I want the dancer to move smoothly between the sampled poses, so that the blend and the cut do not look jumpy.

**Reason (recorded decision).** The owner said "The transitions are still a bit jumpy, we have to make it a bit smooth" and "i think the transition jumps are because there are less frames, is there a way you can increase the number of frames to make the transitions realistic, the jumpiness is throughout and I am guessing that is because of not having enough frames per second". The owner then answered "okay option 1.", which is to draw in-between poses at the Display_Refresh_Rate. The Pose_Frames are sampled at the Sample_Rate, which is lower than the Display_Refresh_Rate. This requirement changes drawing only.

#### Acceptance Criteria

1. WHILE playback runs, THE Mashup_App SHALL draw every view (the A view, the B view, the blend view and every view of the Comparison_View) once per Display_Refresh_Rate callback from the Interpolated_Pose at the Playback_Time of that callback.
2. WHEN the Playback_Time lies between two Neighbour_Frames, THE Mashup_App SHALL build the Interpolated_Pose by rotating each Bone_Direction from the lower Neighbour_Frame to the upper Neighbour_Frame by the Interpolation_Fraction along the shorter arc, using the same direction-rotation rule as the Blender, and SHALL NOT average two Bone_Directions that point in opposite directions.
3. IF two Bone_Directions of one Bone in the Neighbour_Frames are opposite within 1 degree, THEN THE Mashup_App SHALL use the Bone_Direction of the nearer Neighbour_Frame for that Bone, so that the result is defined and deterministic.
4. THE Interpolated_Pose SHALL keep the Bone_Length of every Bone equal to the Reference_Length used by the Skeleton, within Length_Tolerance of blend-test-page Requirement 12.1.
5. THE Mashup_App SHALL interpolate the root (hip) position and the Hip_Screen_Position linearly by the Interpolation_Fraction.
6. WHILE playback is paused, or WHEN the user moves the scrub control, THE Mashup_App SHALL show the exact Pose_Frame at the selected position and SHALL NOT show an Interpolated_Pose.
7. WHEN the Interpolation_Fraction is 0 or 1, THE Interpolated_Pose SHALL equal the matching Neighbour_Frame within Identity_Tolerance of blend-test-page Requirement 13.1.
8. IF either Neighbour_Frame is an Unfilled_Frame, THEN THE Mashup_App SHALL mark the Interpolated_Pose as an Unfilled_Frame, SHALL show it under the Unfilled_Frame marking of blend-test-page, and SHALL draw the pose of the nearer Neighbour_Frame without interpolation.
9. THE Depth_Cue (Requirement 43.9), the facing cue and the Hip_Bounce placement (Requirement 43.10) SHALL use the Interpolated_Pose and the Playback_Time, so that no cue steps at a Pose_Frame boundary, and THE Median_Hip_Y of Requirement 43.13 SHALL stay computed from the Pose_Frames and not from Interpolated_Poses.
10. THE Frame_Readout SHALL keep displaying the integer Pose_Frame number, which is the nearest Pose_Frame to the Playback_Time.
11. WHILE the Recorder records, THE Recorder SHALL capture the blend view canvas at the Recording_Frame_Rate of 60 frames per second, and THE Mashup_App SHALL draw the recorded view from the Interpolated_Pose at each captured frame.
12. IF the browser rejects a canvas capture at 60 frames per second, THEN THE Recorder SHALL record at the highest rate that the browser accepts, from 30 frames per second downward, and THE Mashup_App SHALL display the rate in use before the recording starts.
13. THE Mashup_App SHALL take the Playback_Time of every view, of the Generated_Beat, of the clip audio and of the Recorder from the same playback clock, so that the drawn pose and the sound stay in sync within 1 frame at the Sample_Rate.
14. THE Mashup_App SHALL change no Pose_Frame, no Blend_Frame, no output of the Blender, no Tempo_Estimate, no Working_BPM, no Speed_Scale and no Cut_Point_Search result, because the Interpolated_Pose affects drawing only.
15. WHILE playback runs, THE Mashup_App SHALL complete the drawing of all visible views within the Draw_Budget at each Display_Refresh_Rate callback.
16. IF the drawing of one refresh exceeds the Draw_Budget for 30 consecutive callbacks, THEN THE Mashup_App SHALL draw the views other than the blend view at the Sample_Rate without interpolation and SHALL display that it did so.
17. FOR ALL Playback_Time values inside the Output_Timeline, THE Mashup_App SHALL produce the same Interpolated_Pose for the same Pose_Frames on every run (deterministic).
18. THE Mashup_App SHALL keep the Hard_Cut view of the Comparison_View as a cut: the Interpolated_Pose SHALL NOT blend across the switch from Clip A to Clip B in that view.

### Requirement 50: Fuller hands and feet on the Skeleton_Figure (Stage M2, Cuttable cut order 7)

**User Story:** As a user, I want to see fingers and toes on the skeleton, so that the figure looks more vivid.

**Reason (recorded decision).** The owner asked "is there a way I can see the fingers of toes and hands as well in the skeletans? That would become more vivid". For tonight the answer is fuller drawn hands and feet. Real finger tracking with RTMW is deferred until after the RTMW spike in `spikes/rtmw.md`.

#### Acceptance Criteria

1. THE Skeleton_Figure SHALL draw each Hand_Figure as a palm with five fingers, where each finger has joint segments drawn as bone shapes (a metacarpal and phalanges) with a knuckle knob at each joint.
2. THE Skeleton_Figure SHALL draw each Foot_Figure with five toes and the arch bones, as bone shapes with knobbed ends.
3. THE Mashup_App SHALL orient each Hand_Figure from the tracked wrist and elbow points, and each Foot_Figure from the tracked ankle, heel and toe points, of the Pose_Frame or Interpolated_Pose being drawn.
4. THE Mashup_App SHALL display a note that the fingers and toes are drawn and not tracked, and that they do not move on their own.
5. THE Mashup_App SHALL keep every part of the Hand_Figure and the Foot_Figure inside the Drawing_Area under the Keep_Inside_Margin, by the rule of Requirement 43.8.
6. THE Hand_Figure and the Foot_Figure SHALL follow the Depth_Cue of Requirement 43.9, with the depth of each shape taken from its parent wrist or ankle joint.
7. THE Mashup_App SHALL draw the Hand_Figure and the Foot_Figure in the Skeleton_Figure style only, and SHALL keep the Frankenstein_Figure and the Stick_Figure unchanged.
8. THE Hand_Figure and the Foot_Figure SHALL use no image asset, no copied artwork and no likeness of any studio character, as Requirement 43.3 states for the Skeleton_Figure.
9. THE Drawn_Detail SHALL change no Pose_Frame, no Blend_Frame, no joint position, no output of the Blender, no Tempo_Estimate, no Working_BPM, no Speed_Scale and no Cut_Point_Search result, because the Drawn_Detail affects drawing only.
10. THE Mashup_App SHALL produce the same Drawn_Detail for the same Pose_Frames on every run (deterministic).
11. WHERE the Requirement 50 work is cut (cut order 7), THE Skeleton_Figure SHALL keep the simple hand and foot bones of Requirement 43.2.

## Open questions for the owner

Status key: **Answered** means the owner has answered. **Open** means no answer is recorded.

1. **Primary user. Answered.** Owner's answer, verbatim: "wanna be TikTok stars". Recorded in the Introduction: the primary user is the aspiring TikTok star (short-form dance creator), and choreographers are secondary.
2. **Hand-counted tempo of the sample pair. Delegated to the assistant.** Owner's words, verbatim: "hand counts you guess the standard counts". A Provisional_Count (a Standard_Tempo_Range and a BPM per sample Clip) will be recorded in `show-me/M1.md` after the tempo spike, labelled as provisional (Requirement 23.10 to 23.12). The owner can replace it with a real tap count at any time (Requirement 23.13). The independent check stays available and blocks nothing else. Earlier method answer, owner's words: "approve the suggest A and C". Method A: the owner taps the beat with the Tap_Tempo_Button for 15 to 20 seconds per sample Clip (the Clips loop) and records the BPM per Clip. The motion estimate must lie within the Tempo_Tolerance of that count, and a result at exactly double or half is reported as an Octave_Error and not as a pass, with the x2 and /2 control as the remedy. Method C: alongside it, the owner records the Nearest_Standard_Tempo for each Clip from the Standard_Tempo_Range list in the Glossary, and the report shows the estimate next to its nearest standard tempo and whether the estimate lies in the same range as the owner's pick. Both are recorded in `show-me/M1.md` with the method (tap count), the BPM, the Nearest_Standard_Tempo and range, and the date (Requirement 23.1). The actual numbers have not been supplied, and none is invented. The program computes and displays its estimate with a Confidence (Requirement 3.4), and the check of Requirement 23 stays in place. Question: What are the tapped BPM and the Nearest_Standard_Tempo of `a.json` and of `b.json`? They are needed before Stage M1 can pass (Requirement 23.7).
3. **Tolerance for the motion estimate against the hand count.** Is a Tempo_Tolerance of 3 percent acceptable? (Proposed value.)
4. **Tolerance for generated-beat BPM.** Is a Backing_Beat_Tolerance of 1 percent acceptable? (Proposed value.)
5. **Tolerance for the pose-term worsening.** Is a Pose_Term_Tolerance of 10 percent acceptable? (Proposed value.)
6. **Low-confidence threshold.** Is a Low_Confidence_Threshold of 0.5 acceptable? (Proposed value.)
7. **Beat jump tolerance.** Is a Beat_Jump_Tolerance of 30 milliseconds acceptable? (Proposed value.)
8. **Sample pair audio.** The samples are pose JSON only, so the sample pair has no clip audio and always uses the Generated_Beat. Is that correct, or will you supply audio that you own for the samples?
9. **Maximum clip lengths for the 20-second recording.** What are the longest expected input clip lengths, and should a longer Output_Timeline be cut at 20 seconds from the start, or centred on the Transition_Window? Partly answered on 3 December by the choice "Centre the recording on the cut" (Requirement 45); the longest expected input clip length still matters for Requirement 48.
10. **Recording format preference. Answered.** Owner's answer, verbatim: "Provide both options, I think webm you can play directly on the browser where as mp4 you have to download and play on a local mp4 player." Implemented in Requirement 34: when the browser can record both, the user chooses the format before recording and WebM is the default; the UI notes that MP4 is better for TikTok upload and iPhone playback; when only one format is supported, that format is used and named. Accuracy note: in current browsers both formats generally play directly in Chrome, Edge and Firefox. Safari records MP4 only, and its WebM playback is limited. The owner's reasoning therefore holds mainly for Safari, and the choice stays with the user.
11. **Scope of the demo video, README and write-up. Answered.** Owner's answer, verbatim: "Yes track everything until and unless specified specifically. for instance I don't want to store the files present under clips folder". Interpretation: everything is committed by default, and the only exclusions are `clips/` and the generated or downloaded artefacts that `.gitignore` already lists. Recorded as Requirement 42. Assumption the owner may change: a demo video larger than 50 MB is flagged to the owner and not committed silently.
12. **Release tag name. Answered.** Owner's answer, verbatim: "v1.0.0 sounds good". The Release_Tag is named `v1.0.0` (Requirement 39.2).
13. **Uploaded track for the crossfade.** Should the "uploaded track" option take one file per clip (as drafted in Requirement 30.2) or one single track for the whole mashup?
14. **Working BPM for the pair. Answered, interpretation awaits confirmation.** Owner's answer, verbatim: "For the tempo the program should be able to identify the ideal beat based on the dance movements." Interpretation implemented: the program chooses one Working_BPM for the pair from the motion-based estimates of both Clips and their x2 and /2 alternatives within 60 to 180 BPM. It picks the value that keeps both Clips inside 0.85x to 1.15x with the least total scaling, and prefers the higher-Confidence Clip on a tie. Each Clip is scaled to the Working_BPM, and the Generated_Beat plays at the Working_BPM through the whole blend and cut, so there is no ramp (Requirements 20 and 31). If no value fits the range, the warning and the Bar_Boundary_Cut offer apply, and the Working_BPM falls back to the Clip_BPM of the higher-Confidence Clip. Manual override, tap tempo, the BPM field and the x2 and /2 toggle stay available. Question for the owner: **please confirm that "ideal beat" means this selection rule.** Also confirm that in the fallback case the beat may not match the second Clip, because the Clips then play unscaled.
15. **Skeleton figure style. Answered.** Owner's words, verbatim: "Is it possible to put an actual skeleton there", "that would be really spooky", then chose "Add Skeleton as a third style, default [Also do the depth cue (fix 1), Also keep the bounce in Follow camera (fix 2)]". Recorded as Requirement 43 and as amendments to Requirement 24.4, 24.6 and 24.8. The depth range, thickness range, darkening range and the 5-frame smoothing window are proposed values that the owner may change.
15. **Skeleton figure style. Answered.** Owner's words, verbatim: "Is it possible to put an actual skeleton there", "that would be really spooky", then chose "Add Skeleton as a third style, default [Also do the depth cue (fix 1), Also keep the bounce in Follow camera (fix 2)]". Recorded as Requirement 43 and as amendments to Requirement 24.4, 24.6 and 24.8. The depth range, thickness range, darkening range and the 5-frame smoothing window are proposed values that the owner may change.

16. **Analysis_Length. Open.** Proposed value: 15 seconds (last 15 s of Clip A, first 15 s of Clip B). Is 15 seconds acceptable?
17. **Minimum_Clip_Length. Open.** Proposed value: 3 seconds. A shorter video is rejected with a message (Requirement 48.7). Is 3 seconds acceptable?
18. **Manual Trim_Window. Open.** Proposed: out of scope for this release, with fixed windows only (Requirement 48.8). Do you want a manual choice of the window later?
19. **Drone chord pattern and bell. Open.** Proposed: A minor, D minor, A minor, E minor, each held for 2 bars (8-bar cycle), and a detuned bell at the start of every 4th bar on the chord root two octaves up. Are these acceptable?
20. **Spooky sound values. Open.** Proposed: kick pitch 120 Hz falling to 45 Hz with a 0.5 s decay, clap repeat at half a beat and 40 percent level, reverb tail 1.5 s, Beat_Peak_Limit minus 1 dBFS. The owner's listening judgement decides the final values (Requirement 44.18).
21. **GPU_Tolerance. Open.** Proposed: mean 2D landmark difference 0.01, 95th percentile 0.03 (normalised image coordinates), mean world difference 0.03 m. Is this acceptable?
22. **Record window near the end of the output. Open.** Proposed: follow the owner's rule, so a cut near the end gives a Record_Window shorter than 20 seconds with less of Clip B (Requirement 45.8). The alternative is to move the start earlier to keep 20 seconds. Which do you prefer?
23. **Minimum_Recording_Length. Open.** Proposed value: 1 second for Record_From_Here (Requirement 46.4).
24. **Release tag. Open.** Has `v1.0.0` already been created? If yes, the proposed tag of the final release is the next free patch version, `v1.0.1` (Requirement 39.6).
25. **Draw_Budget. Open.** Proposed: 8 milliseconds for all visible views per refresh on the owner's machine, and a fallback after 30 slow callbacks (Requirement 49.15 and 49.16). Is this acceptable?
26. **Real finger and toe tracking. Open.** Deferred until after the RTMW spike in `spikes/rtmw.md`. No requirement covers tracked fingers yet. Do you want one after the spike?
