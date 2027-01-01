# WorkPass 2: vision

One process for all cameras (`service.py`), started by the core service. The models are loaded once; only the connections to
the cameras are small processes of their own. Both sides talk in lines of JSON over stdin and stdout.

## People

| File | Job |
| --- | --- |
| `people/chip.py` | Puts a model on the Intel graphics chip, or on the processor |
| `people/finder.py` | Finds people and their body points in one picture |
| `people/tracker.py` | Gives everybody a number that stays the same while they walk |
| `people/lines.py` | Counting lines and check lines. Only geometry |
| `people/looks.py` | Clothes: notices when a number went to somebody else |
| `people/faces.py`, `people/names.py` | Finds and judges faces; several together decide a name |
| `people/entries.py`, `people/photos.py` | From a step over the line to a finished entry with its best photo |
| `people/scene.py` | One camera: puts these parts together. No threads, no clock |
| `service.py` | All cameras, the order of work, and the talk with the core |

Needs only Python, NumPy, OpenCV, OpenVINO and lap. Torch and Ultralytics are no longer loaded.

What runs when: a still camera with nobody in view is checked once a second; faces are looked for only of people without a
sure name, on a thread of their own, so counting never waits; JPEGs are made only for what is saved or looked at; cameras
without AI are opened only while somebody looks at them.

## Video

| File | Job |
| --- | --- |
| `capture/connection.py` | One connection to one stream, as a process of its own. No AI. |
| `capture/buffer.py` | Shared memory for the pictures. Nobody waits for anybody. |
| `capture/process.py` | Starts and ends a connection process, also a frozen one. |
| `capture/policy.py` | The rules: when to retry, when to use the sub-stream, when to go back to main. |
| `capture/camera.py` | All cameras together: newest picture, health and list of drops. |

A camera normally has one process. During an outage it has two for a moment: the one shown and the one being tried.
The password goes to the process through its input, never through a command line, a file or a log.

Tests (no camera and no office pictures needed; `tests/fake_recorder.py` makes its own video):

```
python tests/test_people.py     # counting, names, service with made-up people, about 2 s
python tests/test_policy.py     # rules, hours of trouble in simulated time, about 1 s
python tests/test_video.py      # real processes against a fake recorder, about 45 s
python tests/test_leaks.py      # nothing stays behind, about 15 s
```
