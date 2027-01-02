# NetraIQ WorkPass 2: plan

Status: approved on 1 Jan 2027. Done: video part, AI service, database, staff, entries, reports, data import, recorder search,
backup, camera health, the link between vision and core, the screens, and the Windows app with its installer (2 Jan 2027).
Next: PDF and CSV, a test with real cameras, then the trial beside the old app (step 6).

Goal: the same functions as today (dept43), with new code underneath that is lighter, steadier and easier to change.

## Why rewrite

Measured on the office PC (i9-9880H, Quadro T2000) or read from the code:

| Today | Effect |
| --- | --- |
| One full AI process per camera, about 750 MB of memory each | Every extra camera loads all the models again |
| The same process reads the video and runs the AI | A frozen camera connection can force an AI restart |
| `cabin_monitor.py` is one file of 3,064 lines; it also holds eating, gesture, clothing and table code that WorkPass does not need | Hard to change safely |
| The shipped app is a patched compiled file (9,819 lines), newer than `desktop/src` | There is no proper source for what clients run |
| The bundled Python folder is 1.4 GB | Big full installer |
| The Raspberry Pi has its own backend and a shim | Work is done twice |

## New architecture

```
 camera 1 -> video reader 1 --+
 camera 2 -> video reader 2 --+--> AI service (one) --> core service --> screens
 camera N -> video reader N --+    models loaded once   database,        Windows app
   main/sub-stream switch          shared by cameras    reports, API     or browser
```

1. **Video reader** (Python, one small process per camera, no AI). Connects, reconnects, moves to the sub-stream after 40 s and returns to main by itself. If it freezes, only this reader restarts; people being followed and counts are kept.
2. **AI service** (Python, one for all cameras). Split into small parts: detect, track, count lines, faces, names, photos.
3. **Core service** (TypeScript, outside the window process). Cameras, staff, departments, counts, reports, backup. One API for Windows and the Pi.
4. **Screens** (React and TypeScript, new design). Updates are pushed when something happens, instead of asking again and again.

## Only necessary jobs run

| Job | Runs when |
| --- | --- |
| Find people | The picture changes, plus a safety check every second |
| Find a face | A person is near a line or still has no sure name |
| Recognise a face | A clear new face was found; stops once the name is sure |
| Full-size photo | Someone crosses a line |
| Live picture for the screen | Someone has that camera open |
| Reports | Someone opens one, or a day ends |
| Sitting, eating, gestures, clothing, tables | Not part of WorkPass 2 |

When the PC is busy, counting has first priority, then names, then live pictures.

## Functions that stay the same

- NVR, IP camera and webcam setup, find channels, connection test, password protection
- In and Out cameras, counting lines, check lines, door directions
- Camera grid with date choice, People list, confirm / wrong name / new person / don't train
- Staff and photos, self-learning from sure matches, "Seen by the cameras"
- Departments, who is inside, reports by day, person and date range, PDF and CSV
- PIN, tray, start with Windows, backup and restore, English and Gujarati

## New functions

- **System health page**: per camera main or sub-stream, last picture, every drop with time and reason
- **Alert** when a camera is without a picture for too long
- **Correct a count**: change In to Out, with a history of who was changed and when
- **Search** a person across all days and cameras

## Models

- Fine-tuning is an experiment, not a promise. An earlier office-trained person model was worse: it found 122 of 141 people, the standard one 139.
- Person model: train on stairs, groups and bent heads, checked on videos kept out of training. It ships only if it beats the current one.
- Face model: AuraFace stays. We tune its limits, not the network; there are too few staff photos to train it safely.
- Training stays on our own PC. Office pictures never go to GitHub or a cloud service.
- Licence: YOLO is AGPL and must be settled before wider sale. An Apache-licensed person model is compared in the same test.

## Data and safety

- WorkPass 2 uses its own data folder and imports a copy of the old data. The old app and its data are not changed, so going back is always possible.
- Camera passwords stay encrypted and never enter logs or GitHub.

## Steps

| Step | Result | Done when |
| --- | --- | --- |
| 1 | Video reader and core service | Every cut, freeze and sub-stream test passes without an AI restart |
| 2 | AI service | On the same test videos, counts and names are at least as good as dept43 |
| 3 | Data import, reports, staff | Reports match the old app on a copy of the same data |
| 4 | New screens | Every function in the list above works |
| 5 | Model experiment | Result table: old against new |
| 6 | Trial beside the old app on the office PC | Several days of equal or better counts |

Each step is committed and pushed to `workpass-next`. An exe is built only when asked for.

Targets, to be measured: under half of today's memory with two cameras, and no app restart after a camera drop.

## Step 2: results so far

Six made-up group videos with 72 people who come in (1 Jan 2027, simulated clock; face checks at three speeds):

| | dept44 | WorkPass 2 |
| --- | --- | --- |
| Counted, of 72 | 59 | 63 to 64 |
| Counted too many | 0 | 0 |
| Right name | 31 | 29 to 30 |
| Wrong name | 0 | 0 |
| Entry photo shows somebody else | 3 | 4 to 5 |

Real time, all parts together, both cameras full of people all the time: about 9 pictures a second per camera, 1.25 processor
cores. The models take about 440 MB, once for all cameras.

Still open in step 2:

- One or two right names fewer than dept44: borderline faces. Change the limits only together with a test against strangers.
- Not tested with a real camera yet, nor the memory target (the test played its videos inside the service).
- On the sub-stream, entry photos are as coarse as that stream; the first WorkPass could ask the recorder for a sharp one.

## Windows app: how to build

1. `node windows/build.mjs --electron <dir> --python <dir> --models <dir> --out <empty dir>` (`--only-app` refreshes the code in an existing folder).
2. `makensis /DSTAGE=<that dir> /DOUT=<exe> /DVERSION=2.0.0 windows/installer.nsi`

It installs as "NetraIQ WorkPass 2", beside the first WorkPass, and holds no camera password. Cameras and staff are copied from
the first WorkPass at the first start, when the user asks for it.
