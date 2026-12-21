// All page text (English only). Copied unchanged from the old static site's i18n.js.
export type IconName =
  | "sun" | "moon" | "arrow" | "check" | "plus" | "calendar" | "grid" | "utensils" | "activity" | "shield" | "report"
  | "users" | "scan" | "bell" | "video" | "building" | "lock" | "eyeoff" | "outbound" | "alert" | "userx" | "flame" | "ban"
  | "play" | "settings" | "sparkles" | "user" | "home" | "cpu" | "clock" | "help";

export type Question = readonly [label: string, icon: IconName, title: string, points: readonly string[], side: string, note: string];
export type Feature = readonly [label: string, icon: IconName, title: string, points: readonly string[], tag: string, note: string];
export type Step = readonly [title: string, text: string];
export type AlertInfo = readonly [name: string, what: string, action: string];
export type Qa = readonly [question: string, answer: string];
export type GuideStep = readonly [title: string, text: string, where: string];
export type GuidePage = readonly [name: string, icon: IconName, what: string, tip: string];
export type Chapter = readonly [seconds: number, label: string];

export const T = {

    navHome: "Home", navBehaviour: "Behaviour", navFeatures: "Features", navHow: "How it works", navGuide: "How to use", navAlerts: "Alerts", navPrivacy: "Privacy", navFaq: "FAQ",
    learnMore: "Learn more", nextLabel: "Next",
    theme: "Theme", light: "Light", dark: "Dark", language: "Language", menu: "Menu",
    badge: "AI video analytics for workplaces",
    h1a: "Understand how your organisation ", h1b: "really works", h1c: ".",
    signIn: "Sign in",
    behEyebrow: "Behaviour insights", featEyebrow: "Capabilities", howEyebrow: "Setup", alertEyebrow: "Safety", privEyebrow: "Trust", faqEyebrow: "FAQ",
    insightLabel: "What you learn",
    mockOcc: "Occupancy today", mockLive: "Live", toastTitle: "Lunch peak", toastBody: "Canteen 92% full at 1:10 PM", chipTitle: "Fall detected", chipBody: "Meeting Room 2 · just now",
    navDash: "Dashboard", navLive: "Live", navVisits: "Visits", navLunch: "Lunch",
    ctaTitle: "See your organisation clearly.", ctaSub: "Use the cameras you already have. Set up in an afternoon, insights from day one.",
    footTag: "Organisational behaviour analytics from the CCTV you already have.", footProduct: "Product",
    eyebrow: "Organisational behaviour analytics",
    h1: "Understand how your organisation really works.",
    lead: "HANA NetraIQ Lite turns the CCTV you already have into insight on how people use your workplace: when they arrive, where they spend time, how they gather, eat and move – so you can improve culture, space and wellbeing with facts, not guesses.",
    ctaMain: "Explore behaviour insights", ctaSecond: "See what it can do",
    tick1: "Works with NVR / DVR, IP, Wi-Fi cameras and webcams", tick2: "No new cameras to buy", tick3: "Patterns across teams – not individual surveillance",
    mockTitle: "Dashboard · Today", mock1: "People in office now", mock2: "Space visits today", mock3: "Tables in use", mock4: "Open alerts", mockNote: "Illustrative preview",
    worksWith: "Works with", anyRtsp: "Any RTSP / IP camera", webcams: "USB webcams",
    behTitle: "Behaviour patterns, not just headcount",
    behSub: "Pick a question leaders ask about their organisation and see how HANA NetraIQ Lite answers it.",
    featTitle: "What HANA NetraIQ Lite measures", featSub: "The signals behind the behaviour insights.",
    howTitle: "How it works",
    howSub: "An edge device sits next to your cameras. Only results leave the building – it never needs an inbound connection.",
    alertTitle: "Alerts that matter", alertSub: "Click an alert type to see what your team receives.",
    snapshot: "snapshot of the moment",
    privTitle: "Built with privacy in mind",
    faqTitle: "Questions",
    footer: "Organisational behaviour analytics.", backTop: "Back to top ↑",
    questions: [
      ["Attendance & rhythm", "calendar", "When does the organisation actually show up?", ["Arrival, departure and peak hours by day and area", "Which days are busy and which are quiet", "Time spent in the office per visit"], "Presence patterns", "Set policies and schedules around real habits."],
      ["Space & collaboration", "grid", "How do people use and share space?", ["Which rooms, desks and tables are used – and which sit empty", "How long people stay in each space", "Where informal gatherings and meetings happen"], "Space utilisation", "Right-size offices and design for how teams work."],
      ["Breaks & lunch", "utensils", "How do people take breaks and eat together?", ["Lunch timing, duration and canteen crowding", "Table use and eating activity", "Peaks that cause queues or missed breaks"], "Break & lunch habits", "Spot overworking and plan canteen capacity."],
      ["Activity & wellbeing", "activity", "Are people active, or stuck at their desks?", ["Posture and activity levels across the day", "Team-level trends over weeks", "No individual scoring"], "Activity trends", "Support wellbeing with team-level evidence."],
      ["Safety & compliance", "shield", "Is the workplace safe and are rules followed?", ["Falls, fire and smoke detected in seconds", "Unknown people and smoking in restricted areas", "History of incidents with pictures"], "Incident patterns", "React fast and fix places where problems repeat."],
      ["AI summaries", "report", "What changed – in plain words?", ["Hourly and daily AI-written reports", "Ask questions about your organisation in plain language", "Reports per hour and per day"], "Reports & Ask AI", "Leaders get answers, not raw charts."]
    ],
    features: [
      ["People & visits", "users", "Who is where, and for how long", ["Live count of people per room and camera", "Visits per day with entry and exit times", "Staff named only if enrolled with consent; everyone else anonymous"], "Occupancy & visits", "The base for every behaviour insight."],
      ["Tables & lunch", "utensils", "Table and meal activity", ["Which tables are in use and for how long", "Detects eating activity at lunch", "Peak lunch times and crowding"], "Table monitoring", "Canteen and meeting-table demand."],
      ["Posture & activity", "scan", "What people are doing", ["Standing, sitting, walking", "Objects in use around people", "Per-camera live analysis"], "Activity signals", "Understand work and break rhythms."],
      ["Safety alerts", "bell", "Instant alerts when it matters", ["Falls and people on the floor", "Fire and smoke", "Unknown people and smoking"], "Real-time notifications", "Problems reported in seconds."],
      ["Live view", "video", "Watch live, anywhere", ["Live pictures and analysis in the browser", "Works over the internet without opening your router", "Every camera side by side"], "Live analysis", "Check any space from the dashboard."],
      ["Multi-company", "building", "Run many offices", ["Each company has its own logins and data", "Admin portal for companies and users", "Several edge devices and cameras per company"], "Admin portal", "For groups, landlords and service providers."]
    ],
    steps: [
      ["Connect cameras", "Add your NVR/DVR, IP cameras or webcams on the website. Every channel becomes a camera."],
      ["Install the edge app", "One command on an office PC or Raspberry Pi 5. It installs the AI engine and starts with the computer."],
      ["AI runs on site", "People, posture, activity, tables and hazards are analysed locally, one process per camera."],
      ["See the patterns", "Behaviour insights, visits, reports and alerts appear on your private dashboard."]
    ],
    alerts: [
      ["Fall detected", "Person on the floor in Meeting Room 2", "Sent to the notifications page with a snapshot so someone can help straight away."],
      ["Unknown person", "Unrecognised person at the entrance", "Compared against enrolled staff. Unknown visitors raise an alert with a picture."],
      ["Fire / smoke", "Smoke seen on the pantry camera", "Highest-priority alert so the right people react before it spreads."],
      ["Smoking", "Smoking in a no-smoking area", "Logged with time and place, so policy can be enforced fairly."]
    ],
    privacy: [
      ["Anonymous by default", "People appear as anonymous numbers in reports. Staff are named only if enrolled with their consent."],
      ["Separate per company", "Each company sees only its own cameras and data. The admin portal never sees camera data."],
      ["Encrypted camera passwords", "Camera passwords are stored encrypted and sent only to the edge device that uses them."],
      ["Outgoing connections only", "The edge device works behind any office router. Nothing connects in to your network."]
    ],
    faq: [
      ["Do I need new cameras?", "No. HANA NetraIQ Lite works with the NVR/DVR, IP or Wi-Fi cameras and webcams you already have (Dahua, CP Plus, Hikvision and other RTSP brands)."],
      ["Does it monitor individual employees?", "No. Insights are about patterns across spaces and teams. Reports show people as anonymous numbers; only staff enrolled with their consent are named."],
      ["Where does the AI run?", "On an edge device at your site: an office PC or Raspberry Pi 5. Only results are sent to the dashboard."],
      ["Do I have to open ports on my router?", "No. The edge device only makes outgoing connections."],
      ["How many cameras can one device analyse?", "A recent office PC runs AI on 2–4 cameras at once; a Raspberry Pi 5 on 1–2. Plain pictures work for many more."],
    ],

    // ---- "How to use" guide page (/guide)
    guideEyebrow: "Guide",
    guideTitle: "How to use HANA NetraIQ Lite",
    guideSub: "Watch the 2-minute demo, then follow the steps. From sign-in to your first AI report in an afternoon.",
    videoEyebrow: "Product demo",
    videoTitle: "See every page in 2 minutes",
    videoSub: "A guided tour of the dashboard: live analysis, cameras, alerts, staff, visits, reports and setup.",
    videoSoon: "Demo video coming soon",
    videoPlay: "Play demo video",
    chaptersLabel: "Chapters",
    chapters: [
      [0, "Introduction & sign in"], [19, "Dashboard & AI reports"], [35, "Live analysis"], [51, "All cameras"],
      [66, "Safety & security alerts"], [82, "Staff recognition"], [94, "Visits"], [104, "Lunch & conference room"],
      [118, "AI & reports"], [131, "Setup"], [144, "Summary"],
    ],
    startEyebrow: "Get started", startTitle: "Up and running in 7 steps", startSub: "Do these once. After that, NetraIQ runs by itself and the dashboard fills in through the day.",
    guideSteps: [
      ["Sign in", "Open your dashboard link and sign in with the username and password from your administrator. Owners see every page; other roles see only what they need.", "Sign in page"],
      ["Connect the office device", "Add an office PC or Raspberry Pi 5 that is on the same network as your cameras, then run the one-line install command shown with its setup code. It shows as Online within a minute.", "Setup"],
      ["Add your recorder and cameras", "Add your NVR or DVR once and every channel becomes a camera. Wi-Fi and IP cameras and USB webcams can be added one by one. For each camera, pick what it looks at: work area, meeting room, lunch area or general.", "Setup → Cameras"],
      ["Switch the AI on where it matters", "Turn AI on for the spaces you care about most, such as desks, the entrance or the kitchen. The other cameras still show up-to-date snapshots.", "All cameras"],
      ["Tell the AI about your organisation", "Describe your organisation, your goals and what each camera looks at. Every report then focuses on what matters to you.", "AI & reports"],
      ["Enrol your staff (optional)", "Add a few clear photos of each team member, always with their consent. Cameras can then tell staff apart from visitors and strangers.", "Staff"],
      ["Turn on desktop alerts", "Click Enable desktop alerts so falls, fire or smoke and unknown people pop up on your computer the moment they happen.", "Notifications"],
    ],
    pagesEyebrow: "Every page, explained", pagesTitle: "What each page is for", pagesSub: "The dashboard has two groups: Monitor, for what is happening, and Manage, for how it is set up.",
    monitorLabel: "Monitor", manageLabel: "Manage", tipLabel: "Tip",
    guideMonitor: [
      ["Dashboard", "home", "Your daily overview: people in view, the busiest rooms, computer work and a chart of every room through the day. An AI insight is written every half hour, in English or Gujarati.", "Click Generate now for a fresh report at any time."],
      ["Live analysis", "activity", "Every AI camera in real time. Each person is tracked with their posture (sitting, standing, walking) and what they are doing, plus the objects around them.", "Use it to check a room right now without opening the recorder."],
      ["All cameras", "grid", "Every camera on the site with a live picture or snapshot. Switch the AI on or off per camera.", "Keep the AI on the rooms that answer your questions; the rest stay as snapshots."],
      ["Notifications", "bell", "Safety and security alerts with the picture taken at that moment: person fell down, fire or smoke, smoking and unknown people. Filter by type or date.", "If a staff member shows as unknown, use Identify to add the photo to their profile."],
      ["Lunch", "utensils", "How the team uses the kitchen and meeting rooms: sitting, eating and talking, measured at team level only.", "Compare days to plan lunch slots and room bookings."],
      ["Visits", "calendar", "The entry and exit log. Every visit the cameras see, with the time each person arrived and left.", "Pick a date to see who came in that day and for how long."],
    ],
    guideManage: [
      ["Setup", "settings", "Connect everything: the office device that runs the AI, your NVR/DVR and every camera. Changes reach the office device within a minute.", "Set each camera's area (work, meeting, lunch or general) so activity is read correctly."],
      ["AI & reports", "sparkles", "Tell the AI about your organisation, your goals and each camera, choose the report language and see past reports.", "A few clear sentences about your goals make reports far more useful."],
      ["Staff", "users", "Enrol your team's faces, with consent. Up to 40 photos per person, from uploads or from camera snapshots.", "Add photos from different angles and lighting for better recognition."],
      ["Account", "user", "Your username, role and company, and where you change your password.", "Switch the dashboard between English and Gujarati from the EN / ગુ toggle at the top."],
    ],
    dayEyebrow: "Everyday use", dayTitle: "A typical day with NetraIQ",
    guideDay: [
      ["clock", "Morning", "Open the Dashboard to see who is in and read the overnight report. Check Notifications for anything that happened after hours."],
      ["activity", "During the day", "Glance at Live analysis or All cameras when you need to. Desktop alerts tell you about falls, fire or unknown people as they happen."],
      ["report", "End of day", "Read the day's AI report, look at Visits and Lunch for patterns, and note anything to discuss with the team."],
    ],
    troubleEyebrow: "Troubleshooting", troubleTitle: "Quick fixes",
    guideTrouble: [
      ["A camera shows “No picture”", "Check that the camera or recorder is powered on and on the same network as the office device. On Setup, open the camera and check its address, channel and password."],
      ["The office device shows Offline", "Make sure the PC or Raspberry Pi is switched on and connected to the internet. It reconnects by itself; no ports need to be opened on your router."],
      ["Staff are shown as unknown people", "Open the alert and use Identify to add that photo to the right person, or add more photos on the Staff page."],
      ["Live analysis feels slow", "Each office device can run the AI on a few cameras at once (2–4 on a recent PC, 1–2 on a Raspberry Pi 5). Turn the AI off on less important cameras, or add another device."],
      ["Reports miss what I care about", "Add more detail in AI & reports: your goals, team size, working hours and what each camera looks at."],
    ],
} as const;

export type Content = typeof T;
