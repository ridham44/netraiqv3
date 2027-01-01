# WorkPass 2: vision

`capture/` is done and tested: it keeps every camera on the best stream. The AI parts come next (see `../PLAN.md`, step 2).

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
python tests/test_policy.py     # rules, hours of trouble in simulated time, about 1 s
python tests/test_video.py      # real processes against a fake recorder, about 45 s
python tests/test_leaks.py      # nothing stays behind, about 15 s
```
