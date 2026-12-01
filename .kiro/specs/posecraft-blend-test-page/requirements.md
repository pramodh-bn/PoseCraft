# Requirements Document

## Introduction

The PoseCraft blend test page is a static, browser-only web page. Its single purpose is to let one person judge whether a blend of dance clip A into dance clip B looks like one continuous dance. The user loads two local portrait videos, the page extracts poses with MediaPipe Pose Landmarker, and the page plays A, B and the blend as stick figures on a canvas.

The requirements are ordered by the stated order of work. The viewable page comes first and the tests come second.

- **Stage 1 (Requirements 1 to 10, 16 and 17):** the page. Stage 1 is complete when the user can load two videos or the two sample dancers, see A, B and the blend, and adjust the transition. Requirements 16 and 17 sit at the end of the document so that existing requirement numbers stay stable. Requirement 17 publishes the page to GitHub Pages.
- **Stage 2 (Requirements 11 to 15):** the automated property tests. Stage 2 is optional for now. The page is complete and usable without Stage 2, and no Stage 1 requirement depends on a Stage 2 result.

Requirements 8 and 9 define the blend math. The optional tests in Stage 2 verify that math.

### Blend behaviour

The blend behaviour is defined only by this document, as follows:

1. **Bone lengths.** Every Bone keeps a fixed Reference_Length, taken as the median Bone_Length over the detected frames of Clip A.
2. **Hip position.** The hip position follows the Root_Trajectory rule in Requirement 9. The Blender integrates a blended hip velocity, then shifts the result by the Recentring_Offset scaled by the Blend_Weight over the Transition_Window, so that after the window the hip position equals the matching Clip B hip position. The hips keep moving through the transition, with no jump and no freeze, and the blend figure shows no constant offset from the B view. The hip position does not come from Clip A alone.
3. **Opposite and nearly opposite directions.** The Blender rotates each Bone about a Rotation_Axis chosen from the previous output frame, and never averages the two directions (Requirement 8).
4. **Skeleton.** The Skeleton includes the pelvis derived from the hip landmarks, the spine, the neck, the heels and the toes (Requirement 6).
5. **Transition length bounds.** MIN_TRANSITION_LENGTH is 3 frames and MAX_TRANSITION_LENGTH is 90 frames (Requirement 10).
6. **Timeline.** The whole Transition_Window lies inside both clips, so the Blender holds or repeats no frame of Clip A or Clip B during the transition (Requirements 9 and 10).

## Glossary

- **Test_Page**: The static web page that loads two videos, extracts poses, and plays and blends them.
- **Pose_Extractor**: The Test_Page component that runs MediaPipe Pose Landmarker in video mode on a loaded video and returns landmarks per sampled frame.
- **Pose_Landmarker**: MediaPipe Pose Landmarker from `@mediapipe/tasks-vision`.
- **Clip**: The ordered Pose_Frames extracted from one video. Clip A is the first video, Clip B is the second.
- **Pose_Frame**: One sampled frame containing the 3D joint positions (world landmarks) of the Skeleton and the Hip_Screen_Position.
- **World_Landmarks**: The 3D landmark coordinates in metres reported by the Pose_Landmarker, centred on the hips.
- **Image_Landmarks**: The normalised 2D landmark coordinates in the video frame reported by the Pose_Landmarker.
- **Hip_Screen_Position**: The 2D position of the pelvis in the video frame, computed from Image_Landmarks as normalised coordinates from 0 to 1, that records where the hips move on screen.
- **Sample_Rate**: The fixed extraction rate of 30 frames per second.
- **Skeleton**: The fixed set of joints and Bones, rooted at the pelvis. It contains pelvis, spine, neck, head, both shoulders, elbows and wrists, both hips, knees and ankles, and both heels and toes.
- **Bone**: A connection between a parent joint and a child joint in the Skeleton.
- **Bone_Length**: The Euclidean distance between the parent and child joint of a Bone in one Pose_Frame.
- **Bone_Direction**: The unit vector from the parent joint to the child joint of a Bone.
- **Reference_Length**: The length of a Bone used for every Blend_Frame, equal to the median of that Bone's Bone_Length over the detected frames of Clip A. For real extracted clips whose bone lengths vary from frame to frame, a Blend_Frame uses this median length and not the Bone_Length of that frame.
- **Detected_Frame**: A sampled frame in which the Pose_Landmarker detects a pose. Frames filled by interpolation or held by the Pose_Extractor are not Detected_Frames.
- **Missing_Frame**: A sampled frame in which the Pose_Landmarker detects no pose.
- **Short_Gap**: A run of consecutive Missing_Frames no longer than 5 frames.
- **Long_Gap**: A run of consecutive Missing_Frames longer than 5 frames.
- **Unfilled_Frame**: A Missing_Frame inside a Long_Gap. An Unfilled_Frame carries a Placeholder_Pose and an unfilled flag.
- **Placeholder_Pose**: A copy of the pose of the nearest Detected_Frame before the gap, stored in an Unfilled_Frame so that every Pose_Frame of a Clip holds a complete pose.
- **Blender**: The module that produces Blend_Frames from Clip A, Clip B and the Transition_Settings.
- **Blend_Frame**: A Pose_Frame produced by the Blender for one output frame.
- **Transition_Settings**: The transition start (an A frame index), the transition length (in frames) and the B start (a B frame index).
- **Transition_Start**: The index of the output frame at which the Transition_Window begins. This index is also the index of the matching Clip A frame.
- **Transition_Length**: The number of output frames in the Transition_Window.
- **B_Start**: The index of the Clip B frame that matches the first frame of the Transition_Window.
- **DEFAULT_TRANSITION_LENGTH**: The default Transition_Length of 30 frames (1 second at the Sample_Rate).
- **Transition_Window**: The output frames from Transition_Start up to but not including Transition_Start plus Transition_Length.
- **Fit_Constraint**: The pair of conditions Transition_Start plus Transition_Length is at most the number of Clip A frames, and B_Start plus Transition_Length is at most the number of Clip B frames.
- **Blend_Weight**: The value in the closed range 0 to 1 produced by passing the linear progress through the ease-in-out curve.
- **Rotation_Axis**: The unit vector about which the Blender rotates a Bone_Direction from the Clip A direction to the Clip B direction.
- **Near_Opposite**: The condition that the angle between the Clip A and Clip B directions of a Bone is at least pi minus NEAR_OPPOSITE_MARGIN radians, where NEAR_OPPOSITE_MARGIN is 0.01.
- **Root_Trajectory**: The sequence R(i) of hip positions of the Blend_Frames, on screen and in world space. R(i) equals the Integrated_Hip_Position P(i) before the Transition_Window, equals P(i) minus the Recentring_Offset times the Blend_Weight inside the Transition_Window, and equals the matching Clip B hip position after the Transition_Window.
- **Integrated_Hip_Position**: The sequence P(i) of hip positions obtained by taking the Clip A hip position for output frames before Transition_Start and then adding to the previous position the blended hip velocity inside the Transition_Window and the Clip B hip velocity after it. P(i) is computed separately for the on-screen and the world-space hip position.
- **Recentring_Offset**: The vector D equal to P(i) minus the Clip B hip position at the matching frame, for any output frame i at or after Transition_Start plus Transition_Length. D is constant over those frames because the hip velocities there are those of Clip B. D is computed separately for the on-screen and the world-space hip position, and equals zero when Clip A and Clip B are the same clip with matching cut points.
- **Max_Weight_Step**: The largest increase of the Blend_Weight between two consecutive output frames of the Transition_Window. For the smoothstep ease-in-out curve, Max_Weight_Step is at most 1.5 divided by Transition_Length.
- **Follow_Camera**: The view option that, while on, draws each figure with its pelvis at the horizontal centre of the Drawing_Area and at a fixed vertical position, in all three views.
- **Keep_Inside_Margin**: The margin of 2 percent of the Drawing_Area width and height that every joint of a drawn figure keeps from the edges of the Drawing_Area.
- **Cut_Point_Search**: The search that proposes Transition_Settings by comparing pose and movement speed near the end of Clip A and the start of Clip B.
- **Search_Window**: The last 2 seconds of Clip A and the first 2 seconds of Clip B.
- **Output_Timeline**: The sequence of output frames of the blend, indexed from 0.
- **Drawing_Area**: The rectangle on a canvas in which one stick-figure view is drawn. The Drawing_Area has the aspect ratio of the source video of that view.
- **Drawing_Scale**: The single value, in canvas pixels per metre, that converts World_Landmarks to canvas pixels for all joints, both axes and all frames of one view.
- **Length_Tolerance**: The maximum relative difference between a Blend_Frame Bone_Length and its Reference_Length, set to 1e-6.
- **Identity_Tolerance**: The maximum absolute difference per joint coordinate between a Blend_Frame and the matching Clip A frame, set to 1e-6 metres.
- **Direction_Tolerance**: The maximum angle between a Blend_Frame Bone_Direction and the matching Clip B Bone_Direction, set to 1e-6 radians.
- **Input_Motion**: The value M, the maximum per-frame displacement of any joint (or of the hip position, for the Root_Trajectory) over the Clip A frames and the Clip B frames used by the blend.
- **Root_Smoothness_Bound**: The maximum allowed per-frame displacement of the hip position of a Blend_Frame, equal to the Input_Motion of the hip position plus the length of the Recentring_Offset times Max_Weight_Step. It applies separately to the on-screen and the world-space hip position. The Smoothness_Bound for non-root joints is unchanged.
- **Pose_Difference**: The value P, the maximum over all joints and all Transition_Window frames of the distance between the joint position in the matching Clip A frame and in the matching Clip B frame, with both poses built from the Reference_Lengths and expressed relative to the pelvis.
- **Smoothness_Bound**: The maximum allowed per-frame joint displacement of a Blend_Frame, equal to Input_Motion plus C times Pose_Difference divided by Transition_Length, where C is 3, because the steepest slope of the ease-in-out curve is above its average slope (1.5 times for the standard smoothstep curve), so a single frame can cover more than its even share of the sweep, and 3 leaves headroom for that and for the extra distance a rotating Bone's joint travels.
- **Property_Test_Suite**: The optional automated property-based tests of Stage 2.
- **Pose_Generator**: The test generator that produces random valid Clips.
- **Start_Command**: The single shell command that starts the Test_Page locally.
- **Fetch_Command**: The single shell command `npm run fetch-model` that downloads the Pose_Landmarker model file into the local project.
- **Sample_Clip_File**: A JSON file in the `public/samples` directory of the project (`a.json` for Clip A, `b.json` for Clip B) that holds pre-extracted pose data for one Clip. It holds a schema version, the Sample_Rate, the source video width and height, and one entry per sampled frame. Each entry holds either the joint positions of the Skeleton joints and the Hip_Screen_Position, or null for a Missing_Frame. It holds no video, image, face or other pixel data.
- **Sample_Schema_Version**: The integer `schemaVersion` field of a Sample_Clip_File. The Test_Page supports the version 1.
- **Sample_Button**: The button labelled "Try with sample dancers" on the Test_Page.
- **Export_Command**: The single shell command `npm run export-samples -- <videoA> <videoB>` that extracts two local videos with the Pose_Extractor and writes the two Sample_Clip_Files.
- **Export_Browser**: A locally installed Chromium-based browser (Google Chrome or Microsoft Edge) that the Export_Command drives through puppeteer-core.
- **Deploy_Workflow**: The GitHub Actions workflow in `.github/workflows/deploy.yml` that builds the static site and deploys it to GitHub Pages.
- **Base_Path**: The URL path prefix under which the Test_Page is served. It is `/` for local use and `/PoseCraft/` on GitHub Pages. The build reads it from the environment variable `BASE_PATH`, and the Test_Page code reads it at runtime from `import.meta.env.BASE_URL`.

## Requirements

### Requirement 1: Local startup (Stage 1)

**User Story:** As a developer, I want to set up and start the page with a few commands, so that I can begin judging blends quickly.

#### Acceptance Criteria

1. THE Test_Page SHALL start locally with the Start_Command `npm start` after one prior `npm install` and one run of the Fetch_Command.
2. WHEN the Start_Command runs, THE Test_Page SHALL serve a static page that needs no backend process.
3. WHEN the Fetch_Command runs, THE Fetch_Command SHALL download the Pose_Landmarker model file into a model directory of the local project.
4. THE Test_Page SHALL serve the Pose_Landmarker model file and the WebAssembly files from the local project, so that the page needs no network access after `npm install` and the Fetch_Command.
5. IF the Pose_Landmarker model file is missing from the local project, THEN THE Test_Page SHALL display a message that names the missing file and the Fetch_Command.
6. IF the Fetch_Command fails to download the model file, THEN THE Fetch_Command SHALL print the failing URL and the error, and SHALL exit with a non-zero status.

### Requirement 2: Privacy of video and pose data (Stage 1)

**User Story:** As a dancer, I want my video and pose data to stay on my device, so that nothing about my footage is shared.

#### Acceptance Criteria

1. THE Test_Page SHALL process video and pose data only in the browser.
2. THE Test_Page SHALL send no network request that carries video data or landmark data.
3. THE Test_Page SHALL read the selected videos through local object URLs and not upload them.
4. THE Test_Page SHALL provide no accounts, no database and no avatar or FBX export.

### Requirement 3: Load two local videos (Stage 1)

**User Story:** As a user, I want to pick two local videos, so that I can blend one dance into the other.

#### Acceptance Criteria

1. THE Test_Page SHALL provide one file input for video A and one file input for video B.
2. WHEN the user selects a video file for A or B, THE Test_Page SHALL load that video and start pose extraction for it.
3. THE Test_Page SHALL accept videos of different durations for A and B.
4. THE Test_Page SHALL accept portrait-orientation videos.
5. IF the selected file cannot be decoded as video, THEN THE Test_Page SHALL display an error that names the file and the failed clip (A or B).
6. WHEN the user selects a new file for A or B, THE Test_Page SHALL discard the previous Clip for that slot and extract the new Clip.

### Requirement 4: Pose extraction at a fixed frame rate (Stage 1)

**User Story:** As a user, I want poses extracted at a fixed frame rate with visible progress, so that I can see how far extraction has got and how reliable it is.

#### Acceptance Criteria

1. THE Pose_Extractor SHALL run the Pose_Landmarker in video mode.
2. THE Pose_Extractor SHALL sample each video at the Sample_Rate.
3. WHILE extraction runs for a clip, THE Test_Page SHALL display the number of frames processed and the total number of frames for that clip.
4. WHEN extraction for a clip finishes, THE Test_Page SHALL display the number of Missing_Frames in that clip.
5. THE Pose_Extractor SHALL record both World_Landmarks and Image_Landmarks for every Detected_Frame.
6. IF the Pose_Landmarker fails to initialise, THEN THE Test_Page SHALL display the error message from the Pose_Landmarker.
7. WHILE extraction runs, THE Test_Page SHALL keep the page responsive to input.

### Requirement 5: Smoothing and gap handling (Stage 1)

**User Story:** As a user, I want jitter removed and every detection gap handled, so that the stick figures move smoothly and the blend never receives an empty frame.

#### Acceptance Criteria

1. WHEN extraction for a clip finishes, THE Pose_Extractor SHALL smooth each landmark coordinate over time to reduce jitter.
2. WHEN a Short_Gap lies between two Detected_Frames, THE Pose_Extractor SHALL fill each Missing_Frame in the gap by interpolating between the two Detected_Frames.
3. WHEN a Long_Gap lies between two Detected_Frames, THE Pose_Extractor SHALL store a Placeholder_Pose and an unfilled flag in each Unfilled_Frame of the gap.
4. THE Pose_Extractor SHALL deliver every Clip to the Blender with one complete Pose_Frame for every sampled frame, so that the Clip frame count equals the number of sampled frames and no Pose_Frame is empty.
5. IF a Missing_Frame lies before the first or after the last Detected_Frame of a clip, THEN THE Pose_Extractor SHALL hold the nearest Detected_Frame for it and count it as an Unfilled_Frame.
6. THE Test_Page SHALL display separately the number of Missing_Frames, the number filled and the number of Unfilled_Frames for each clip.
7. WHILE the playback position lies on an Unfilled_Frame of Clip A or Clip B, THE Test_Page SHALL mark that frame in the matching view as unfilled.
8. IF a clip has no Detected_Frame, THEN THE Test_Page SHALL display an error that names the clip and SHALL NOT enable blending.

### Requirement 6: Skeleton from MediaPipe landmarks (Stage 1)

**User Story:** As a user, I want a full-body skeleton including pelvis, spine, neck, heels and toes, so that the stick figure shows the whole dancer including the feet.

#### Acceptance Criteria

1. THE Pose_Extractor SHALL derive the pelvis as the midpoint of the left hip and right hip landmarks.
2. THE Pose_Extractor SHALL derive the neck as the midpoint of the left shoulder and right shoulder landmarks.
3. THE Pose_Extractor SHALL derive the spine joint as the point halfway between the pelvis and the neck.
4. THE Pose_Extractor SHALL include the left and right heel and the left and right foot-index (toe) landmarks as Skeleton joints.
5. THE Pose_Extractor SHALL include the head, shoulders, elbows, wrists, hips, knees and ankles as Skeleton joints.
6. THE Skeleton SHALL be rooted at the pelvis, with each Bone listed parent before child.
7. THE Pose_Extractor SHALL compute the Hip_Screen_Position from the Image_Landmarks of the left and right hips.
8. THE Pose_Extractor SHALL take the joint positions of each Pose_Frame from the World_Landmarks.

### Requirement 7: Stick-figure playback (Stage 1)

**User Story:** As a user, I want to see A, B and the blend as stick figures with play, pause and scrub, so that I can judge the result by eye.

#### Acceptance Criteria

1. THE Test_Page SHALL draw a stick figure on a canvas for each of A, B and the blend.
2. THE Test_Page SHALL provide play, pause and a scrub control for the playback position.
3. WHEN the user presses play, THE Test_Page SHALL advance all three views together at the Sample_Rate.
4. WHEN the user presses pause, THE Test_Page SHALL hold all three views at the current frame.
5. WHEN the user moves the scrub control, THE Test_Page SHALL show the matching frame in all three views.
6. WHEN playback reaches the last frame of the Output_Timeline, THE Test_Page SHALL pause.
7. WHILE Follow_Camera is off, THE Test_Page SHALL draw each stick figure at its Hip_Screen_Position for the matching frame, so that on-screen hip movement is visible.
8. WHILE the playback position lies inside the Transition_Window, THE Test_Page SHALL mark the Transition_Window on the scrub control.
9. WHILE the mapped frame index of a clip lies beyond the last frame of that clip, THE Test_Page SHALL draw the last frame of that clip in the matching view, and WHILE the mapped frame index of Clip B lies below 0, THE Test_Page SHALL draw the first frame of Clip B in the B view (see criterion 15).
10. THE Test_Page SHALL give the Drawing_Area of the A view the aspect ratio of video A, the Drawing_Area of the B view the aspect ratio of video B, and the Drawing_Area of the blend view the aspect ratio of video A.
11. WHILE Follow_Camera is off, THE Test_Page SHALL convert each joint to canvas pixels by adding the Drawing_Scale times the joint's World_Landmarks offset from the pelvis to the pixel position of the Hip_Screen_Position, where the pixel position equals the normalised Hip_Screen_Position times the width and height of the Drawing_Area.
12. THE Test_Page SHALL apply one Drawing_Scale to both the horizontal and the vertical axis of a view, so that a stick figure keeps its proportions in a Drawing_Area of any aspect ratio.
13. THE Test_Page SHALL use one Drawing_Scale for all frames of a view, equal to the value at which the Skeleton height from the ankle to the head fills 60 percent of the Drawing_Area height, where the A view and the blend view compute the height from the Reference_Lengths, and the B view computes it from the median Bone_Length of each Bone over the Detected_Frames of Clip B, computed in the same way as the Reference_Length.
14. THE Test_Page SHALL map the vertical axis of the World_Landmarks to the vertical axis of the canvas with the same orientation as the Pose_Landmarker output (downward positive).
15. FOR each output frame i, THE Test_Page SHALL show in the A view Clip A frame i, holding the last frame of Clip A once i is beyond it; SHALL show in the B view Clip B frame B_Start plus (i minus Transition_Start), holding the first frame of Clip B while that index is below 0 and the last frame of Clip B once that index is beyond the end; and SHALL show in the blend view Blend_Frame i.
16. THE Test_Page SHALL provide a Follow_Camera option, and SHALL set it to on when the page loads.
17. WHILE Follow_Camera is on, THE Test_Page SHALL convert each joint to canvas pixels by adding the Drawing_Scale times the joint's World_Landmarks offset from the pelvis to a pelvis pixel position at the horizontal centre of the Drawing_Area and at a vertical position fixed at 50 percent of the Drawing_Area height, in each of the A view, the B view and the blend view, so that hip travel does not move a figure toward an edge.
18. WHILE Follow_Camera is off, THE Test_Page SHALL draw each figure as stated in criteria 7 and 11.
19. WHEN the user changes the Follow_Camera option, THE Test_Page SHALL redraw all three views at the current playback position.
20. WHEN a figure is drawn with Follow_Camera on or off, THE Test_Page SHALL shift the drawn figure, and WHEN a shift alone cannot place every joint inside the Drawing_Area, SHALL also shrink the figure, so that every joint of the figure lies inside the Drawing_Area at no less than the Keep_Inside_Margin from each edge.

### Requirement 8: Blend by bone direction (Stage 1)

**User Story:** As a user, I want the blend to interpolate bone directions with fixed bone lengths, so that limbs never stretch or shrink.

#### Acceptance Criteria

1. THE Blender SHALL compute each Blend_Frame by walking the Skeleton from the pelvis outward and, for each Bone, placing the child joint at the parent joint plus the blended Bone_Direction times the Reference_Length.
2. THE Blender SHALL compute each Reference_Length as the median of that Bone's Bone_Length over the Detected_Frames of Clip A, and SHALL ignore interpolated, held and Unfilled_Frames in that median. For real extracted clips whose bone lengths vary from frame to frame, a Blend_Frame uses the median length and not the Bone_Length of that frame.
3. THE Blender SHALL blend each Bone_Direction by rotating from the Clip A direction to the Clip B direction with the Blend_Weight, and SHALL NOT interpolate joint positions.
4. WHEN the angle between the Clip A and Clip B directions of a Bone is above 1e-6 radians, the angle is less than pi minus NEAR_OPPOSITE_MARGIN radians, and the cross product of the two directions has a length above 1e-6, THE Blender SHALL take as the Rotation_Axis the normalised cross product, negated if its dot product with the Rotation_Axis used for that Bone in the previous output frame is negative.
5. WHEN a Bone is Near_Opposite or the cross product of the two directions has a length of at most 1e-6, THE Blender SHALL take as the Rotation_Axis the Rotation_Axis used for that Bone in the previous output frame, made perpendicular to the Clip A direction and normalised.
6. WHEN no previous Rotation_Axis exists for a Bone, THE Blender SHALL choose the Rotation_Axis as the normalised cross product of the Clip A direction with the coordinate axis along which the Clip A direction has the smallest absolute component.
7. THE Blender SHALL keep the Rotation_Axis of each Bone as per-Bone state from one output frame to the next, so that the Rotation_Axis of consecutive output frames has a positive dot product.
8. THE Blender SHALL NOT average, add or linearly interpolate the Clip A and Clip B directions of a Bone to produce a blended direction, including when the Bone is Near_Opposite.
9. WHEN the angle between the Clip A and Clip B directions of a Bone is below 1e-6 radians, THE Blender SHALL return the Clip B direction normalised.
10. WHEN a Bone has a Reference_Length of zero, THE Blender SHALL place the child joint at the parent joint.
11. THE Blender SHALL compute the Blend_Weight as the ease-in-out curve applied to the linear progress through the Transition_Window, with 0 before the Transition_Window and 1 after it.
12. THE ease-in-out curve SHALL return 0 at input 0, return 1 at input 1, stay within 0 to 1, and be non-decreasing.
13. IF a Pose_Frame in Clip A or Clip B contains a non-finite coordinate, THEN THE Blender SHALL throw an error that names the clip and the frame index.
14. WHEN the Blend_Weight is 0, THE Blender SHALL set the blended Bone_Direction to the Clip A direction normalised, and WHEN the Blend_Weight is 1, THE Blender SHALL set the blended Bone_Direction to the Clip B direction normalised, for regular, opposite and Near_Opposite Bones, including Bones whose Rotation_Axis is reused from the previous output frame.
15. WHEN a Bone is opposite or Near_Opposite, so that a rotation about the reused Rotation_Axis (perpendicular to the Clip A direction) ends at a residual angle from the Clip B direction, THE Blender SHALL rotate the rotated direction toward the Clip B direction by that residual angle multiplied by the Blend_Weight, without averaging the Clip A and Clip B directions and without changing the Rotation_Axis chosen under criteria 4 to 7.

### Requirement 9: Frame mapping and hip motion (Stage 1)

**User Story:** As a user, I want a defined mapping from output frames to clip frames and continuous hip motion, so that the dancer neither jumps nor freezes at the transition.

#### Acceptance Criteria

1. THE Blender SHALL map each output frame index i before Transition_Start to Clip A frame i.
2. THE Blender SHALL map each output frame index i from Transition_Start onward to Clip B frame B_Start plus (i minus Transition_Start).
3. WHILE output frame index i lies inside the Transition_Window, THE Blender SHALL blend Bone_Directions between Clip A frame i and Clip B frame B_Start plus (i minus Transition_Start).
4. IF the Transition_Settings violate the Fit_Constraint, THEN THE Blender SHALL throw an error that names the violated condition, so that no Clip A frame or Clip B frame is held or repeated inside the Transition_Window.
5. THE Blender SHALL set the output length to Transition_Start plus the number of Clip B frames from B_Start to the end of Clip B.
6. THE Blender SHALL compute the Root_Trajectory from a hip velocity, and SHALL NOT take the hip position from Clip A alone.
7. WHILE output frame index i lies before Transition_Start, THE Blender SHALL set the hip position R(i) to the Clip A hip position for frame i, which equals the Integrated_Hip_Position P(i).
8. WHILE output frame index i lies inside the Transition_Window, THE Blender SHALL set the hip velocity to the Clip A hip velocity blended toward the Clip B hip velocity with the Blend_Weight, SHALL set P(i) to the previous P plus that velocity, and SHALL set the hip position R(i) to P(i) minus the Recentring_Offset times the Blend_Weight of frame i.
9. WHILE output frame index i lies after the Transition_Window, THE Blender SHALL set the hip velocity to the Clip B hip velocity for the mapped frame, SHALL set P(i) to the previous P plus that velocity, and SHALL set the hip position R(i) equal to the Clip B hip position at frame B_Start plus (i minus Transition_Start).
10. THE Blender SHALL apply the Root_Trajectory rule, including the Recentring_Offset, to both the on-screen hip position and the world-space hip position, with a separate Recentring_Offset for each.
11. THE Blender SHALL keep the displacement of the hip position between consecutive output frames within the larger of the Clip A and Clip B per-frame hip displacement at the matching frames plus the length of the Recentring_Offset times Max_Weight_Step, which is at most the length of the Recentring_Offset times 1.5 divided by Transition_Length for the smoothstep curve, so that the hips neither jump nor freeze at the start or end of the Transition_Window, and so that the hips keep moving through the Transition_Window.
12. WHEN Clip A and Clip B are the same clip with matching cut points, THE Blender SHALL produce a Root_Trajectory equal to the hip trajectory of that clip within Identity_Tolerance, because the Recentring_Offset is zero.
13. IF Transition_Length is below MIN_TRANSITION_LENGTH or above MAX_TRANSITION_LENGTH, THEN THE Blender SHALL throw an error that names the violated bound.
14. WHILE output frame index i lies after the Transition_Window, THE Blender SHALL give the hip position R(i) a distance from the matching Clip B hip position of at most Identity_Tolerance, for both the on-screen and the world-space hip position.

### Requirement 10: Transition search and manual adjustment (Stage 1)

**User Story:** As a user, I want a suggested transition point that I can adjust, so that I can find the cleanest cut and test alternatives.

#### Acceptance Criteria

1. WHEN both clips finish extraction, THE Cut_Point_Search SHALL propose Transition_Settings by minimising a difference score that combines pose difference and movement-speed difference between Clip A frames and Clip B frames inside the Search_Window, choosing the best-scoring pair (Transition_Start, B_Start) among the pairs that satisfy the Fit_Constraint with Transition_Length equal to DEFAULT_TRANSITION_LENGTH and that meet criterion 16.
2. THE Cut_Point_Search SHALL propose only Transition_Settings that satisfy the Fit_Constraint.
3. IF a clip is shorter than the Search_Window, THEN THE Cut_Point_Search SHALL search the whole of that clip.
4. IF no candidate pair in the search satisfies the Fit_Constraint with Transition_Length equal to DEFAULT_TRANSITION_LENGTH and meets criterion 16, THEN THE Cut_Point_Search SHALL choose the best-scoring pair among the pairs that meet criterion 16 and satisfy the Fit_Constraint with some Transition_Length of at least MIN_TRANSITION_LENGTH, and SHALL propose for that pair the largest Transition_Length that satisfies the Fit_Constraint, which is below DEFAULT_TRANSITION_LENGTH and not below MIN_TRANSITION_LENGTH.
5. THE Test_Page SHALL display the proposed Transition_Start, Transition_Length and B_Start, with Transition_Start and Transition_Length in seconds and frames.
6. THE Test_Page SHALL provide controls to set Transition_Start, Transition_Length and B_Start.
7. WHEN the user changes a Transition_Settings value, THE Test_Page SHALL recompute the blend and update the Output_Timeline length and the scrub range.
8. THE Blender SHALL define MIN_TRANSITION_LENGTH as 3 frames (0.1 seconds at the Sample_Rate) and MAX_TRANSITION_LENGTH as 90 frames (3 seconds at the Sample_Rate), and the Blender, the Cut_Point_Search and the Test_Page SHALL share these two constants.
9. THE Test_Page SHALL restrict Transition_Length to the range MIN_TRANSITION_LENGTH to the smallest of MAX_TRANSITION_LENGTH, the number of Clip A frames minus Transition_Start, and the number of Clip B frames minus B_Start.
10. THE Test_Page SHALL restrict Transition_Start to the range 0 to the number of Clip A frames minus the current Transition_Length.
11. THE Test_Page SHALL restrict B_Start to the range 0 to the number of Clip B frames minus the current Transition_Length.
12. IF the user enters a Transition_Settings value that would violate the ranges in criteria 9 to 11, THEN THE Test_Page SHALL clamp that value to the nearest value inside its range and SHALL display a message that names the control, the requested value and the applied value.
13. IF the user enters a value that is not a whole number, THEN THE Test_Page SHALL round the value to the nearest whole frame before applying criterion 12.
14. IF a clip has fewer frames than MIN_TRANSITION_LENGTH, THEN THE Test_Page SHALL display an error that names the clip and SHALL NOT enable blending.
15. WHEN the user presses a restore control, THE Test_Page SHALL reset Transition_Settings to the proposed values.
16. THE Cut_Point_Search SHALL propose only Transition_Settings for which Clip A frame Transition_Start, Clip A frame Transition_Start plus Transition_Length minus 1, Clip B frame B_Start, and Clip B frame B_Start plus Transition_Length minus 1 are all frames that are not Unfilled_Frames.
17. IF no Transition_Settings satisfy criteria 2 and 16, THEN THE Cut_Point_Search SHALL report that no valid transition was found, THE Test_Page SHALL display that message, and THE Test_Page SHALL still allow the user to set Transition_Settings manually.
18. WHERE the user sets Transition_Settings manually, THE Test_Page SHALL apply no restriction from criterion 16, and WHILE any of the four boundary frames named in criterion 16 is an Unfilled_Frame, THE Test_Page SHALL display a warning that names that frame.

### Requirement 11: Pose clip generator (Stage 2, optional)

**User Story:** As a developer, I want a generator of random valid pose clips, so that the property tests cover a wide range of skeletons and motions.

#### Acceptance Criteria

1. THE Pose_Generator SHALL produce Clips whose Pose_Frames contain a 3D position for every joint in the Skeleton and a Hip_Screen_Position.
2. THE Pose_Generator SHALL produce Clips in which every Bone has a Bone_Length between 0.05 and 0.6 metres.
3. THE Pose_Generator SHALL produce Clips of 2 to 120 Pose_Frames, and Clip pairs for blends of at least MAX_TRANSITION_LENGTH plus one frame in Clip A and in Clip B.
4. THE Pose_Generator SHALL produce Bone_Directions that cover the full sphere, including directions parallel, antiparallel and Near_Opposite to the matching Bone_Direction in another generated Clip.
5. WHEN two Clips are generated for one test case, THE Pose_Generator SHALL give the two Clips different Bone_Lengths.
6. THE Pose_Generator SHALL support generating Clips whose frame-to-frame joint motion is bounded by a stated maximum displacement.
7. WHEN the same seed is supplied, THE Pose_Generator SHALL produce the same Clips.
8. THE Pose_Generator SHALL support generating Clips that contain Unfilled_Frames.
9. THE Pose_Generator SHALL produce Clips with one fixed Bone_Length per Bone across all frames of the Clip.

### Requirement 12: Bone length invariant (Stage 2, optional)

**User Story:** As a developer, I want a test that every Blend_Frame keeps the Clip A bone lengths, so that the blend never stretches or shrinks a limb.

#### Acceptance Criteria

1. FOR ALL generated Clip pairs and Transition_Settings that satisfy the Fit_Constraint, THE Property_Test_Suite SHALL verify that every Bone in every Blend_Frame has a Bone_Length within Length_Tolerance of its Reference_Length.
2. THE Property_Test_Suite SHALL run at least 100 generated cases for the bone-length property.
3. THE Property_Test_Suite SHALL check Blend_Frames before, at the first and last frame of, inside, and after the Transition_Window.
4. THE Property_Test_Suite SHALL include transition lengths of MIN_TRANSITION_LENGTH and MAX_TRANSITION_LENGTH.
5. THE Property_Test_Suite SHALL include blends in which a Bone_Direction in Clip A is opposite to the same Bone_Direction in Clip B, blends in which the two directions are Near_Opposite, and blends in which the two directions differ by less than 1e-6 radians.
6. THE Property_Test_Suite SHALL include blends in which one Bone has a Reference_Length of zero and verify that Bone has length zero in every Blend_Frame.
7. FOR ALL blend weights in the closed range 0 to 1, THE Property_Test_Suite SHALL verify that the Bone_Length of every Bone in a pose blended directly at that weight is within Length_Tolerance of its Reference_Length.
8. IF a Bone_Length differs from its Reference_Length by more than Length_Tolerance, THEN THE Property_Test_Suite SHALL fail and report the Bone, the frame index, the expected length and the actual length.
9. WHEN a property case fails, THE Property_Test_Suite SHALL report the seed and the shrunk counterexample.
10. THE Property_Test_Suite SHALL verify that the Reference_Length of each Bone equals the median of that Bone's Bone_Length over the Detected_Frames of Clip A, including Clips that contain Unfilled_Frames.

### Requirement 13: Identity and end-of-transition properties (Stage 2, optional)

**User Story:** As a developer, I want tests that A blended with A reproduces A and that B takes over after the transition, so that the blend adds no distortion at either end.

#### Acceptance Criteria

1. FOR ALL generated Clips in which each Bone_Length is the same in every frame (as produced by the Pose_Generator), WHEN the Blender receives the Clip as both Clip A and Clip B with matching cut points, THE Property_Test_Suite SHALL verify that every joint coordinate and the Root_Trajectory of every Blend_Frame are within Identity_Tolerance of the matching Clip A frame.
2. THE Property_Test_Suite SHALL run at least 100 generated cases for the identity property.
3. FOR ALL generated Clip pairs and Transition_Settings that satisfy the Fit_Constraint, THE Property_Test_Suite SHALL verify that every Bone_Direction of every Blend_Frame after the Transition_Window is within Direction_Tolerance of the matching Clip B Bone_Direction.
4. THE Property_Test_Suite SHALL verify that every Bone_Direction of every Blend_Frame before the Transition_Window is within Direction_Tolerance of the matching Clip A Bone_Direction.
5. IF a joint coordinate differs from the matching Clip A frame by more than Identity_Tolerance, THEN THE Property_Test_Suite SHALL fail and report the joint, the frame index and the difference.
6. IF a Bone_Direction after the Transition_Window differs from Clip B by more than Direction_Tolerance, THEN THE Property_Test_Suite SHALL fail and report the Bone, the frame index and the angle.
7. FOR ALL generated Transition_Settings that violate the Fit_Constraint, THE Property_Test_Suite SHALL verify that the Blender throws an error that names the violated condition.
8. FOR ALL generated Bones that are regular, opposite or Near_Opposite, THE Property_Test_Suite SHALL verify that the blended Bone_Direction at Blend_Weight 0 equals the Clip A direction normalised and at Blend_Weight 1 equals the Clip B direction normalised, each within Direction_Tolerance, and SHALL report the Bone, the weight and the angle on failure.

### Requirement 14: Smoothness and rotation-axis consistency (Stage 2, optional)

**User Story:** As a developer, I want tests that smooth inputs give a smooth blend and that opposite directions rotate consistently, so that the blend shows no sudden joint jumps or axis flips.

#### Acceptance Criteria

1. FOR ALL generated Clip pairs whose Input_Motion is at most a stated maximum, THE Property_Test_Suite SHALL verify that no joint of the Blend_Frames moves between consecutive output frames by more than the Smoothness_Bound, which includes the Pose_Difference divided by the Transition_Length.
2. THE Property_Test_Suite SHALL include Clip pairs with a large Pose_Difference and a small Transition_Length, and verify the Smoothness_Bound for them.
3. THE Property_Test_Suite SHALL check consecutive frame pairs before, inside, across the boundaries of, and after the Transition_Window.
4. THE Property_Test_Suite SHALL verify the Root_Smoothness_Bound, which includes the re-centring term of the Recentring_Offset times Max_Weight_Step, for the Root_Trajectory on screen and in world space, and SHALL verify that the hip position after the Transition_Window equals the matching Clip B hip position within Identity_Tolerance.
5. FOR ALL generated Clip pairs in which a Bone is opposite or Near_Opposite in Clip A and Clip B across the Transition_Window, THE Property_Test_Suite SHALL verify that the Rotation_Axis of that Bone in each frame of the Transition_Window has a positive dot product with the Rotation_Axis of the previous frame.
6. FOR ALL generated Clip pairs in which a Bone has exactly opposite directions and the Clip A direction of that Bone is constant across the Transition_Window, THE Property_Test_Suite SHALL verify that the Rotation_Axis of that Bone is the same in every frame of the Transition_Window. WHEN the Clip A direction of that Bone moves across the Transition_Window, criterion 5 (positive dot product with the Rotation_Axis of the previous frame) applies instead.
7. FOR ALL generated Clip pairs in which a Bone has opposite directions, THE Property_Test_Suite SHALL verify that the blended Bone_Direction at the middle of the Transition_Window is a unit vector perpendicular to the Rotation_Axis.
8. IF a joint moves between consecutive output frames by more than the Smoothness_Bound, THEN THE Property_Test_Suite SHALL fail and report the joint, the frame index, the displacement and the bound.
9. THE Property_Test_Suite SHALL verify that every coordinate of every Blend_Frame is a finite number.
10. THE Property_Test_Suite SHALL verify that a non-finite input coordinate in any frame of Clip A or Clip B causes a Blender error that names the clip and the frame index.

### Requirement 15: Offline single-command test execution (Stage 2, optional)

**User Story:** As a developer, I want the tests to run offline with one command, so that I can run them whenever I choose to.

#### Acceptance Criteria

1. THE Property_Test_Suite SHALL run with the single command `npm test` that does not use watch mode.
2. THE Property_Test_Suite SHALL run without network access.
3. THE Property_Test_Suite SHALL run without video files, without the clips directory and without the MediaPipe runtime.
4. THE Property_Test_Suite SHALL complete within 30 seconds on a developer laptop.
5. WHEN the Property_Test_Suite finishes, THE Property_Test_Suite SHALL report the number of cases run for each property.
6. THE Test_Page SHALL start and operate without the Property_Test_Suite having been run or having passed.

### Requirement 16: Sample dancers and pose export (Stage 1)

**User Story:** As a developer, I want to try the page with two pre-extracted sample dancers and to produce those samples once from my own videos, so that I can judge blends without videos at hand and without committing any footage.

#### Acceptance Criteria

1. THE Test_Page SHALL display the Sample_Button next to the file inputs for video A and video B.
2. WHEN the user presses the Sample_Button, THE Test_Page SHALL load Clip A from `public/samples/a.json` and Clip B from `public/samples/b.json` through a same-origin static request and through no other request.
3. THE Test_Page SHALL upload nothing when the Sample_Button is pressed, so that Requirement 2.2 is unaffected, because no video data or landmark data is sent anywhere.
4. THE Sample_Clip_File SHALL contain the Sample_Schema_Version, the Sample_Rate, the source video width, the source video height, and one entry per sampled frame, where each entry is either the 3D position of each Skeleton joint together with the Hip_Screen_Position, or null for a Missing_Frame.
5. THE Sample_Clip_File SHALL contain no video data, no image data, no face landmark other than the single nose point used as the head joint, and no value that identifies the source video.
6. WHEN the Test_Page loads a Sample_Clip_File, THE Test_Page SHALL use the source video width and height to set the aspect ratio of the Drawing_Area of the matching view as stated in Requirement 7.10.
7. WHEN the Test_Page has loaded both Sample_Clip_Files, THE Test_Page SHALL apply the smoothing and gap handling of Requirement 5, build both Clips, run the Cut_Point_Search of Requirement 10, and provide the Blender, the transition controls and the playback of Requirements 7 to 10, in the same way as for Clips extracted from videos.
8. WHEN the Test_Page has loaded a Sample_Clip_File, THE Test_Page SHALL display the number of Missing_Frames, the number filled and the number of Unfilled_Frames for that clip as stated in Requirement 5.6.
9. THE Test_Page SHALL keep the video upload flow of Requirements 3 to 5 unchanged.
10. WHEN the user selects a video file for A or B after a sample Clip has been loaded, THE Test_Page SHALL discard the sample Clip for that slot and extract the new Clip as stated in Requirement 3.6.
11. IF a Sample_Clip_File is missing, cannot be parsed as JSON, or does not match the structure stated in criterion 4, THEN THE Test_Page SHALL display an error that names the file and states that the Export_Command needs to be run, and SHALL NOT enable blending.
12. IF the Sample_Schema_Version of a Sample_Clip_File is not a version supported by the Test_Page, THEN THE Test_Page SHALL display an error that names the file, the found version and the supported version, and SHALL NOT enable blending.
13. WHEN the Export_Command runs with the paths of two local videos, THE Export_Command SHALL extract both videos with the same Pose_Extractor, the same Sample_Rate and the same Pose_Landmarker model as the Test_Page, and SHALL write `public/samples/a.json` for the first video and `public/samples/b.json` for the second video.
14. THE Export_Command SHALL run offline, using only local files and the Export_Browser driven by puppeteer-core, and SHALL download no browser.
15. WHEN the Export_Command finishes a clip, THE Export_Command SHALL print the number of frames and the number of Missing_Frames of that clip.
16. IF a video path given to the Export_Command does not exist, THEN THE Export_Command SHALL print a message that names the missing path and SHALL exit with a non-zero status.
17. IF the Export_Command finds no Export_Browser, THEN THE Export_Command SHALL print a message that states that Chrome or Edge is needed and SHALL exit with a non-zero status.
18. IF the Pose_Extractor detects no pose in a clip, THEN THE Export_Command SHALL print a message that names that clip and SHALL exit with a non-zero status without writing that clip's Sample_Clip_File.
19. IF the Export_Command is run with fewer than two video paths, THEN THE Export_Command SHALL print its usage and SHALL exit with a non-zero status.
20. THE Export_Command SHALL write Sample_Clip_Files that contain no file name, path, title, timestamp or other metadata of the source video.
21. THE Export_Command SHALL be run once by the developer, and the Sample_Clip_Files it produces SHALL be committed to the repository, so that the Sample_Button works without the source videos.
22. WHERE the source videos are the user's own clips in the git-ignored `clips` directory, THE Export_Command SHALL accept those paths and SHALL write Sample_Clip_Files that satisfy criteria 5 and 20.
23. FOR ALL valid Sample_Clip_Files, reading a file and writing it back SHALL produce an equivalent Sample_Clip_File (round-trip property of the Sample_Clip_File reader and writer).

### Requirement 17: Deployment to GitHub Pages (Stage 1)

**User Story:** As a developer, I want the page built and published to GitHub Pages automatically from the main branch, so that anyone can open the blend test page without installing anything.

#### Acceptance Criteria

1. WHEN a commit is pushed to the `main` branch, THE Deploy_Workflow SHALL build the static site and deploy it to GitHub Pages.
2. WHEN a user starts the Deploy_Workflow manually through `workflow_dispatch`, THE Deploy_Workflow SHALL build the static site and deploy it to GitHub Pages.
3. THE Deploy_Workflow SHALL install dependencies with `npm ci`, then run `npm run fetch-model` so that the model file and the WebAssembly files are present in `public/mediapipe`, and then run `npm run build`, in that order.
4. THE Test_Page repository SHALL NOT contain the Pose_Landmarker model file in git.
5. IF `npm run fetch-model` fails, THEN THE Deploy_Workflow SHALL fail before the build step and SHALL print the failing URL and the error, so that no deployment is published.
6. THE Test_Page build SHALL read the Base_Path from the environment variable `BASE_PATH` and SHALL use `/` when the variable is not set, so that `npm start` behaves as before.
7. THE Deploy_Workflow SHALL run the build with `BASE_PATH` set to `/PoseCraft/`.
8. THE Test_Page SHALL build the model path, the WebAssembly path, the Sample_Clip_File paths and the model-missing check path from the Base_Path, so that all of them resolve under any Base_Path.
9. THE Test_Page deployed on GitHub Pages SHALL need no backend process.
10. THE Test_Page deployed on GitHub Pages SHALL send no network request that carries video data or landmark data, as stated in Requirement 2.2.
11. THE Test_Page deployed on GitHub Pages SHALL serve the model file, the WebAssembly files and the Sample_Clip_Files from the same origin as the page.
12. THE Deploy_Workflow SHALL leave `export.html` out of the built site, because `export.html` is a development-only page for the Export_Command.
13. WHERE the repository owner has set the GitHub Pages source to GitHub Actions in the repository settings, THE Deploy_Workflow SHALL be able to publish the site; THE Deploy_Workflow SHALL NOT change that repository setting, because enabling it is a precondition that the repository owner fulfils.
14. THE project SHALL merge work from a feature branch into the `dev` branch and from the `dev` branch into the `main` branch, in each case by pull request.
15. THE Deploy_Workflow SHALL deploy only the `main` branch.
