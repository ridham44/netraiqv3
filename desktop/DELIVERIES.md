# NetraIQ WorkPass delivery log

As of 30 Dec 2026. The live copy, which the team edits, is the Claude Doc "NetraIQ WorkPass delivery log". This file is a snapshot kept with the code.

Add one row for every exe handed to a client, newest first. Two kinds of exe exist:

- **Full installer** (about 480 MB): installs the app on a new PC. The client version has no customer data. The Work24 version carries the Work24 staff, photos and cameras.
- **Update** (6 MB, or about 141 MB when it carries the AI files): replaces the app and AI code on a PC that already has the app. It never touches the client's cameras, staff faces, photos or counts. The Work24 update also carries the NVR password once. The client update carries none.

## Delivery log

| Date delivered | Client | File delivered | Type | Version | Notes |
| --- | --- | --- | --- | --- | --- |
| 30 Dec 2026 | Rajkot client | NetraIQ-WorkPass-Client-Update-1.0.1-dept37.exe | Update | dept37 | 6.1 MB. Check lines against wrong In or Out counts (to be added on each camera), full-body photo of the same moment. Reported as installed on 30 Dec. Next for Rajkot: dept39. |
| 29 Dec 2026 | Work24 | NetraIQ-WorkPass-Work24-Update-1.0.1-w24.dept38.exe | Update | dept38 | 6.1 MB. Photos on older entries open the whole camera picture, not a zoomed face. Carries the NVR password once. |
| 29 Dec 2026 | Work24 | NetraIQ-WorkPass-Work24-Update-1.0.1-w24.dept37.exe | Update | dept37 | 6.1 MB. Check lines against wrong In or Out counts, full-body photo of the same moment, Edit line in Camera grid. Check lines must be added on each camera. Carries the NVR password once. |
| 29 Dec 2026 | Rajkot client | NetraIQ-WorkPass-Client-Update-1.0.1-dept35.exe | Update | dept35 | 6.1 MB. Clicking a photo opens the same photo, large. |
| 29 Dec 2026 | Rajkot client | NetraIQ-WorkPass-Client-Update-1.0.1-dept34.exe | Update | dept34 | 141.0 MB. Everything since dept28, with the AI files for the graphics card. No Work24 data, no password. |
| 29 Dec 2026 | Work24 | NetraIQ-WorkPass-Work24-Update-1.0.1-w24.dept33.exe | Update | dept33 | 141.0 MB. Camera grid page, more AI on the graphics card, Camera view freeze fix. Carries the NVR password once. |
| 28 Dec 2026 | Work24 | NetraIQ-WorkPass-Work24-Update-1.0.1-w24.dept31.exe | Update | dept31 | 118.3 MB. AuraFace face recogniser (half size), ghost filter, stricter counting. First start takes several minutes while the face data is prepared once. |
| 24 Dec 2026 | Rajkot client | NetraIQ-WorkPass-Client-Update-1.0.1-dept28.exe | Update | dept28 | Client update: no Work24 data, no password. |
| 24 Dec 2026 | Work24 (another PC) | NetraIQ-WorkPass-Work24-Update-1.0.1-w24.dept28.exe | Update | dept28 | Second Work24 PC. Carries the NVR password once. |
| 24 Dec 2026 | Confirm which client | NetraIQ-WorkPass-Client-Update-1.0.1-dept27.exe or NetraIQ-WorkPass-Work24-Update-1.0.1-w24.dept27.exe | Update | dept27 | Confirm which of the two files went out. |
| 22 Dec 2026 | Work24 | NetraIQ-Update-1.0.1-w24.dept12-work24.exe | Update | dept12 | Named the final file for Work24 that day. |
| 22 Dec 2026 | Work24 (confirm) | NetraIQ-Work24-Setup-1.0.1-w24.dept11.exe | Full installer | dept11 | Full install with Work24 staff, photos and cameras. Confirm it was handed over. |
| 21 Dec 2026 | First client (confirm name) | NetraIQ-Offline-Setup-1.0.1-client.exe | Full installer | 1.0.1-client | First client installer, no customer data. |

## Versions and what each one added

Each version includes everything in the versions below it.

| Version | Built | What it added |
| --- | --- | --- |
| dept39 | 30 Dec 2026 | Built for Work24 (6.1 MB, needs dept33 or newer) and Rajkot (6.1 MB, needs dept34 or newer), not delivered yet. A camera connection that freezes (inside the video decoder, where no time limit reaches it) no longer needs a restart of the whole app: `camera_guard` in `cabin_monitor.py` ends that camera's engine after 30 s without a sign of life and the app starts it again; crossings waiting for a name are saved first. After two freezes in a day the video is decoded on the processor. The app also restarts an engine that does not answer for 2 minutes. The sidebar says "reconnecting" instead of the last speed. Line editor: orange arrow in the leaving direction on an Out camera, with a note; a line drawn again keeps its direction. The photo of a crossing is taken within 3 s of it (`cross_photo`). The Rajkot file also brings dept38. |
| dept38 | 29 Dec 2026 | Delivered to Work24 on 29 Dec 2026. Work24 only so far (6.1 MB, needs dept33 or newer on the PC). Clicking a photo on an entry with no picture of the same moment (from before dept36 or dept37) opens the whole camera picture saved at the line, not a zoomed face. The photo itself opens only when that picture is gone too. |
| dept37 | 29 Dec 2026 | Delivered to Work24 on 29 Dec 2026 and to the Rajkot client on 30 Dec 2026. Work24 (6.1 MB, needs dept33 or newer) and Rajkot (6.1 MB, needs dept34 or newer). Check lines against wrong In or Out counts: up to 4 red lines beside a counting line (`checks` in the line's settings); a person counts only after crossing all of them (`gate_cross` in `cabin_monitor.py`). Turning back half way is not counted. Cameras with one line: a wrong first glimpse is taken back when the person walks the other way. The Work24 file also brings the dept35 and dept36 photo changes. |
| dept36 | 29 Dec 2026 | Never sent, replaced by dept37. Rajkot only (6.1 MB, needs dept34 or dept35 on the PC). Clicking a person's photo opens the whole camera picture from the moment that photo was taken (`<face>_f.jpg`, or `..._w.jpg` for a crossing). Entries from before the update open the photo itself. Face photo names carry the time, so one person's photos never overwrite another's after a restart. Deleting face photos on the Staff page removes every copy. |
| dept35 | 29 Dec 2026 | Rajkot only (6.1 MB, needs dept34 on the PC). Clicking a person's photo opens that same photo, large, instead of the separate picture of the whole camera scene. |
| dept34 | 29 Dec 2026 | Delivered to the Rajkot client on 29 Dec 2026; the Work24 file was never sent, replaced by dept37. Camera view page hidden from the menu for now. Camera grid has an "Edit line" (or "Draw line") button beside each camera, and the line editor has a "Back to Camera grid" button. The Work24 file is small (6.1 MB): it leaves out AuraFace and OpenVINO, which dept33 already installed, and stops with a message on a PC that does not have them (`makensis /DNEEDS=dept33`). The client file (141.0 MB) carries everything since dept28. |
| dept33 | 29 Dec 2026 | Work24, delivered 29 Dec 2026. New Camera grid page: each department's In and Out cameras side by side, latest came in / came out, a table of known people (scrolls after 5) and the People list. "See detail report" button on Camera view and Camera grid. Photo badges say "Came in" / "Came out". Staff page: "+ New person" tile on every "Seen by the cameras" card. Face recognition and body matching run on Intel graphics too (face finding stays on the processor). Camera view no longer freezes: the video keeps moving when the AI is behind, and shows "Camera reconnecting" when the camera stops. Sidebar shows graphics card use and GPU or CPU per camera. Department report: "Last out" is only a real exit. The Rajkot client update adds a small OpenVINO and AuraFace. |
| dept32 | 28 Dec 2026 | Work24 only, not delivered. "Someone else / + New person" button on every People entry with a photo. |
| dept31 | 28 Dec 2026 | Work24 (NetraIQ-WorkPass-Work24-Update-1.0.1-w24.dept31.exe, 118.3 MB, delivered 28 Dec 2026; replaced dept30 at 235.5 MB before delivery). Includes the accurate face recogniser AuraFace as a half-size file (`models/face/auraface_fp16.onnx`, 124 MB, weights stored as 16-bit, same results as the 249 MB file; run by OpenVINO where installed, otherwise by OpenCV). The update removes the 249 MB file if an earlier update put it there. In tests AuraFace named in tests 90% named right and none wrong, against 85% and 2 wrong with SFace. Each person is judged by all their photos. Staff face data is prepared once and shared by all cameras. Ghost people (chairs, bags, reflections) are filtered out. Line counts need a real crossing, once per person per direction. People roaming inside are no longer listed as seen. |
| dept29 | 24 Dec 2026 | People list: new button "Yes, correct (don't train)". It confirms the name and saves the camera face as a match reference for that person (`staff/confirmed`, at most 20 per person, oldest dropped), so the AI recognises them more surely. It is not a training photo: it does not count toward the 100 and does not show on the Staff page. Built, not delivered yet. |
| dept28 | 24 Dec 2026 | The OUT camera's Camera view shows "Came out" and "Last exit" (who went out last) instead of "Came in". The Department report and its PDF show people going out by hour, in orange, beside people coming in. |
| dept27 | 24 Dec 2026 | Uses the graphics card. The person model runs on Intel graphics through OpenVINO, with about 9x less processor time. Camera video is decoded on the graphics card (D3D11). Setup lets you choose the main stream (default) or the sub-stream. Setup shows the folder where person photos are saved, with an Open button. Fix: the IN camera lists everyone it sees again, so new people reach the People list. The update grows to about 6 MB. |
| dept26 | 24 Dec 2026 | Camera video over TCP, so pictures do not break over Wi-Fi. |
| dept25 | 24 Dec 2026 | Better person detector: it finds 139 of 141 people on Work24 camera photos, against 122 before, women and men alike. |
| dept21 to dept24 | 22 to 23 Dec 2026 | New name NetraIQ WorkPass. Faces self-learn from confident camera matches. Pictures come from the video stream when the NVR refuses the web login, which fixes the "401" camera cards. The Staff page takes 1 to 5 photos at a time. |
| dept13 to dept20 | 22 Dec 2026 | Up to 100 training photos per person. The suggested name is preselected, with a Save button. Photos open large on click. Camera cards are on one row, and the Department and In/Out buttons are in one row. New page name "Camera view". Demo data removed. Starts with Windows. Tagline "Visual Intelligence". |
| dept12 | 22 Dec 2026 | NVR login: clear messages for a wrong password, a blocked IP, a wrong port or HTTPS. A 10-minute pause stops the NVR locking the PC out. Show password button. |
| dept11 | 22 Dec 2026 | Department report with two dropdowns (Department, Person) and a PDF download of the whole report. |
| 1.0.1-client | 21 Dec 2026 | First client installer: cameras, AI people counting, staff face recognition, reports. |

## Building and installing

- The exes are built on the build PC into `NetraIQ-Work24-data-2026-12-18\dist`. The app code comes from `installed-pc-build/tools/patch_asar.py`, and the update is packaged by `installed-pc-build/build/update.nsi`.
- The graphics-card person model (`engine/models/yolo11n-pose_openvino_model`, 6 MB) is not in git. Make it with `YOLO("yolo11n-pose.pt").export(format="openvino", imgsz=640, half=True)` and copy it into `upd/engine/models/` before building an update. Without it, the engine runs the person model on the processor.
- To install an update on a client's PC, double-click it, then click Next and Finish. The app closes, updates and opens again in about 10 seconds. The previous version is kept in the app folder under `update-backup`.
