export type Dir = "in" | "out" | "seen";
export interface Pass { id: string; camera_id: string; dept_id: string | null; at: string; day: string; dir: Dir; staff_id: string | null; name: string | null; score: number | null; checked: "ok" | "wrong" | "named" | null; photo: string | null; scene: string | null; camera: string }
export interface Person { id: string; name: string; role: string | null; created_at: string; photos: string[]; references: string[] }
export interface Dept { id: string; name: string }
export type Point = [number, number];
export interface Line { id: string; name: string; a: Point; b: Point; in: 1 | -1; checks?: { a: Point; b: Point }[] }
export interface Camera { id: string; name: string; kind: "recorder" | "ip" | "webcam"; recorder_id: string | null; channel: number | null; enabled: boolean; ai: boolean; door: "in" | "out" | null; dept_id: string | null; hint: string | null;
  video_url: string | null; picture_url: string | null; username: string | null; device: string | null; has_password: boolean; lines: Line[] }
export interface Recorder { id: string; name: string; brand: string; host: string; https: boolean; http_port: number; rtsp_port: number; username: string; channels: number; video_pattern: string | null; picture_pattern: string | null; has_password: boolean }
export interface Setup { recorders: Recorder[]; cameras: Camera[] }
export interface Settings { language: "en" | "gu"; theme: "auto" | "light" | "dark"; stream: "main" | "sub"; tray: boolean; watching: boolean; office: { from: string; to: string; days: string[] }; keep_photos_days: number; camera_alert_s: number; has_pin: boolean }
export interface CamHealth { id: string; name: string; ai: boolean; stream: "main" | "sub" | null; graphics_card: boolean; last_picture: string | null; error: string | null; alert: boolean }
export interface Health { running: boolean; chip?: string | null; people?: string; faces?: string; cameras: CamHealth[]; disk_free: number | null }
export interface Averages { days: number; in: string | null; out: string | null; min: number | null }
export interface DeptReport { from: string; to: string; made: string; dept_id: string; dept: string; visits: number; unknown: number; minutes: number; avg: number | null; busiest: number | null; hours: number[]; hours_out: number[]; people_count: number;
  by_day: { day: string; in: number; out: number }[] | null; inside: { who: string; name: string; in: string; minutes: number }[];
  people: { who: string; name: string; visits: number; minutes: number; first_in: string | null; last_out: string | null; avg: Averages | null }[] }
export interface Overview { departments: { dept_id: string; dept: string; visits: number; people: number; unknown: number; minutes: number; avg: number | null; busiest: number | null; inside: number }[]; totals: { visits: number; people: number; unknown: number } }
export interface PersonReport { who: string; name: string | null; visits: { dept_id: string; day: string; in: string | null; out: string | null; how: string; dept: string; minutes: number | null }[] }
export interface FaceGroup { key: string; records: string[]; photos: { file: string; camera: string; at: string }[]; cameras: string[]; first: string; last: string; guess: { name: string; score: number | null } | null }
