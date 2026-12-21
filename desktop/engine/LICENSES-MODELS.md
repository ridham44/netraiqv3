# Models shipped in the NetraIQ Offline installer

Only the files listed here are copied by `scripts/prepare-engine.ps1`. **Status: not for sale until the flagged items are resolved.**

| File | What it does | Source | Licence | Can it be sold? |
|---|---|---|---|---|
| yolo11n-pose_office.pt | people, body points, tracking (office fine-tune) | Ultralytics YOLO11n-pose, fine-tuned by us | AGPL-3.0 | **No**, not without an Ultralytics Enterprise licence |
| yolo11n-pose.pt | fallback of the above | Ultralytics | AGPL-3.0 | **No** (same) |
| yolo11n_office.pt | objects: laptop, phone, cup... (office fine-tune) | Ultralytics YOLO11n, fine-tuned by us | AGPL-3.0 | **No** (same) |
| yolo11n.pt | fallback of the above | Ultralytics | AGPL-3.0 | **No** (same) |
| posture_cls.pt / .json | sitting / standing classifier | ours, YOLO11n-cls on Roboflow Universe human-activities datasets + own crops | AGPL-3.0 + dataset licence | **No / check**: AGPL, and the dataset licence must be confirmed |
| activity_cls.pt / .json | laptop / phone classifier | ours, YOLO11n-cls on Hugging Face Bingsu/Human_Action_Recognition + own crops | AGPL-3.0 + dataset licence | **No / check**: AGPL, and the dataset licence must be confirmed |
| face_landmarker.task | eyes, mouth (talking), head direction | Google MediaPipe | Apache-2.0 | Yes |
| gesture_recognizer.task | hand gestures, hand-to-mouth (eating) | Google MediaPipe | Apache-2.0 | Yes |
| movinet_a0_stream.tflite + kinetics_600_labels.txt | actions (AI detail "Full") | TensorFlow Hub, Kinetics-600 labels | Apache-2.0 (labels CC BY 4.0) | Yes |
| face/face_detection_yunet_2023mar.onnx | face detector | OpenCV Zoo | MIT | Yes |
| face/face_recognition_sface_2021dec.onnx | face recogniser (fallback) | OpenCV Zoo | Apache-2.0 | Yes |
| face/auraface_glintr100.onnx | face recogniser (staff names) | fal.ai AuraFace | Apache-2.0 | Yes |
| reid/person_reid_youtu_2021nov.onnx | same person across frames | OpenCV Zoo (YouTu) | Apache-2.0 | Yes |

Not shipped (the engine switches the feature off): SH17 PPE model (CC BY-NC-SA, non-commercial), InsightFace / Adience
gender models (non-commercial research), SegFormer clothes. These were not present on the build PC and are not in the
installer. Nothing was swapped or retrained.
