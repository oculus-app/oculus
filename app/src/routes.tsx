import type { ComponentType } from "react";
import { Navigate, Outlet, type RouteObject } from "react-router-dom";
import { LoadingFill } from "@/components/ui/layout/PageParts";
import { RouteError } from "@/components/ErrorBoundary";
import SubjectLayout from "@/layouts/SubjectLayout";
import SettingsLayout from "@/layouts/SettingsLayout";
import RevisionLayout from "@/layouts/RevisionLayout";
import StudioLayout from "@/layouts/StudioLayout";
import TasksLayout from "@/layouts/TasksLayout";
import DriveLayout from "@/layouts/DriveLayout";
import HomePage from "@/pages/start/HomePage";
import SubjectTasksRedirect from "@/pages/work/SubjectTasksRedirect";
import SubjectsRedirect from "@/pages/start/SubjectsRedirect";
import VideoRedirect from "@/pages/studio/VideoRedirect";
import { LegacyFilesRedirect } from "@/pages/subject/files/LegacyFilesRedirect";

/** Paths stay synchronous for matching and ⌘-click; page modules load only
 *  when a pane visits them, except Home, which a fresh
 *  pane opens on, and the `/subjects` redirect, which the rail opens. Each
 *  pane builds its own memory router over it
 *  (`app/src/components/tabs/TabPane.tsx`). The shell sits outside them all. */
function PaneRoot() {
  return <Outlet />;
}

/** A route `lazy` for a page module's default export. */
const page = (load: () => Promise<{ default: ComponentType }>) => () =>
  load().then((m) => ({ Component: m.default }));

export const routes: RouteObject[] = [
  {
    path: "/",
    element: <PaneRoot />,
    errorElement: <RouteError />,
    hydrateFallbackElement: <LoadingFill />,
    children: [
      { index: true, element: <HomePage /> },
      // The glass icon's page; the splat is a mode (`app/src/lib/search/searchTab.ts`).
      { path: "search/*", lazy: page(() => import("@/pages/search/SearchPage")) },
      { path: "chat", lazy: page(() => import("@/pages/tools/ChatPage")) },
      { path: "revision", element: <RevisionLayout />, children: [
        { index: true, lazy: page(() => import("@/pages/revision/CheatSheetPage")) },
        { path: "review", lazy: page(() => import("@/pages/revision/ReviewPage")) },
        { path: "quizzes", lazy: page(() => import("@/pages/revision/QuizzesPage")) },
        { path: "artifacts", lazy: page(() => import("@/pages/revision/ArtifactsPage")) },
      ] },
      { path: "calendar", lazy: page(() => import("@/pages/tools/CalendarPage")) },
      {
        // One nav column beside the projects and tasks pages.
        element: <TasksLayout />,
        children: [
          { path: "projects", lazy: page(() => import("@/pages/work/ProjectsIndexPage")) },
          { path: "projects/:projectId", lazy: page(() => import("@/pages/work/ProjectPage")) },
          // Nested under the project, whose columns define its statuses.
          { path: "projects/:projectId/tasks/:taskId", lazy: page(() => import("@/pages/work/TaskPage")) },
          { path: "tasks", lazy: page(() => import("@/pages/work/TasksPage")) },
          // An unfiled task: same page, with a null project and the default board.
          { path: "tasks/:taskId", lazy: page(() => import("@/pages/work/TaskPage")) },
        ],
      },
      // No page: reopens the last subject (SubjectsRedirect).
      { path: "subjects", element: <SubjectsRedirect /> },
      { path: "subjects/:subjectId/projects", element: <SubjectTasksRedirect /> },
      { path: "subjects/:subjectId/tasks", element: <SubjectTasksRedirect /> },
      // A file or lecture as a whole page (a tab, or the side panel), outside
      // SubjectLayout's tabs.
      { path: "subjects/:subjectId/file", lazy: page(() => import("@/pages/subject/files/FilePage")) },
      { path: "subjects/:subjectId/lecture", lazy: page(() => import("@/pages/subject/content/LecturePage")) },
      {
        // SubjectLayout resolves the subject once, via outlet context.
        path: "subjects/:subjectId",
        element: <SubjectLayout />,
        children: [
          { index: true, lazy: page(() => import("@/pages/subject/content/OverviewPage")) },
          { path: "modules", lazy: page(() => import("@/pages/subject/content/ModulesPage")) },
          // Drive's browser rooted at the subject; the splat is the folder
          // (`app/src/lib/drive/routes.ts`). Old sub-tab paths
          // (`files/downloads`…) are redirected by the page.
          { path: "files/*", lazy: page(() => import("@/pages/subject/files/FilesPage")) },
          { path: "lectures", lazy: page(() => import("@/pages/subject/content/LecturesPage")) },
          { path: "announcements", lazy: page(() => import("@/pages/subject/content/AnnouncementsPage")) },
          { path: "assignments", lazy: page(() => import("@/pages/subject/content/AssignmentsPage")) },
          { path: "discussion", lazy: page(() => import("@/pages/subject/content/DiscussionPage")) },
          { path: "lessons", lazy: page(() => import("@/pages/subject/content/LessonsPage")) },
          // Legacy paths that restored tabs and Recent entries may carry.
          { path: "downloads", element: <LegacyFilesRedirect tab="downloads" /> },
          { path: "uploads", element: <LegacyFilesRedirect tab="uploads" /> },
        ],
      },
      // A top-level file as a whole page: it has no subject. A dot-name, as
      // Recent is, so no folder Drive shows can take the route.
      { path: "drive/.file", lazy: page(() => import("@/pages/subject/files/FilePage")) },
      {
        // The data folder: the nav column (My Drive, Recent, the tree)
        // beside the browser; the splat is the data-dir-relative folder
        // (`app/src/lib/drive/routes.ts`). Routes saved before that
        // (`drive/<code>/…`, `drive/recent`) are redirected by the page.
        path: "drive",
        element: <DriveLayout />,
        children: [
          { index: true, lazy: page(() => import("@/pages/drive/DriveFolderPage")) },
          { path: ".recent", lazy: page(() => import("@/pages/drive/DriveRecentPage")) },
          { path: "*", lazy: page(() => import("@/pages/drive/DriveFolderPage")) },
        ],
      },
      {
        // Videos: the nav column (`StudioLayout`) beside the grid, one
        // video's detail, the Components playground, the Themes page and
        // Pronunciation. Any
        // other path below a video's opens the video, and any other Studio
        // path the grid.
        path: "studio",
        element: <StudioLayout />,
        children: [
          { index: true, element: <Navigate to="videos" replace /> },
          { path: "videos", lazy: page(() => import("@/pages/studio/VideosPage")) },
          { path: "videos/:slug", lazy: page(() => import("@/pages/studio/VideoPage")) },
          { path: "videos/:slug/*", element: <VideoRedirect /> },
          { path: "components", lazy: page(() => import("@/pages/studio/ComponentsPage")) },
          { path: "components/:name", lazy: page(() => import("@/pages/studio/ComponentsPage")) },
          { path: "themes", lazy: page(() => import("@/pages/studio/ThemesPage")) },
          { path: "themes/:name", lazy: page(() => import("@/pages/studio/ThemesPage")) },
          { path: "pronunciation", lazy: page(() => import("@/pages/studio/PronunciationPage")) },
          { path: "*", element: <Navigate to="/studio/videos" replace /> },
        ],
      },
      { path: "preview", lazy: page(() => import("@/pages/tools/FilePreviewPage")) },
      { path: "sync", lazy: page(() => import("@/pages/tools/SyncPage")) },
      // The id names a native WebView Rust places under this content area.
      { path: "browse/:id", lazy: page(() => import("@/pages/tools/BrowserPage")) },
      {
        path: "settings",
        element: <SettingsLayout />,
        children: [
          { index: true, element: <Navigate to="canvas" replace /> },
          { path: "canvas", lazy: page(() => import("@/pages/settings/integrations/CanvasPage")) },
          { path: "calendars", lazy: page(() => import("@/pages/settings/integrations/CalendarsPage")) },
          { path: "appearance", lazy: page(() => import("@/pages/settings/AppearancePage")) },
          { path: "browser", lazy: page(() => import("@/pages/settings/integrations/BrowserPage")) },
          { path: "device-sharing", lazy: page(() => import("@/pages/settings/integrations/DeviceSharingPage")) },
          { path: "storage", lazy: page(() => import("@/pages/settings/library/StoragePage")) },
          { path: "about", lazy: page(() => import("@/pages/settings/AboutPage")) },
          { path: "agents", lazy: page(() => import("@/pages/settings/integrations/AgentsPage")) },
          { path: "instructions", lazy: page(() => import("@/pages/settings/integrations/InstructionsPage")) },
          { path: "skills", lazy: page(() => import("@/pages/settings/integrations/SkillsPage")) },
          { path: "chat", element: <Navigate to="../skills" replace /> },
          { path: "opencode", lazy: page(() => import("@/pages/settings/integrations/OpencodePage")) },
          { path: "translation", lazy: page(() => import("@/pages/settings/TranslationPage")) },
          { path: "jobs", lazy: page(() => import("@/pages/settings/library/JobsPage")) },
          { path: "parsing", lazy: page(() => import("@/pages/settings/library/ParsingPage")) },
          { path: "embeddings", lazy: page(() => import("@/pages/settings/library/EmbeddingsPage")) },
          { path: "transcription", lazy: page(() => import("@/pages/settings/library/TranscriptionPage")) },
          { path: "voice", element: <Navigate to="../narration" replace /> },
          { path: "narration", lazy: page(() => import("@/pages/settings/studio/NarrationPage")) },
          { path: "pronunciation", element: <Navigate to="/studio/pronunciation" replace /> },
          { path: "word-timing", lazy: page(() => import("@/pages/settings/studio/WordTimingPage")) },
          // Legacy paths that restored tabs and Recent entries may carry.
          { path: "ai", element: <Navigate to="../agents" replace /> },
          { path: "library", element: <Navigate to="../parsing" replace /> },
          { path: "providers", element: <Navigate to="../opencode" replace /> },
          // Any other page one names opens Settings rather than Home.
          { path: "*", element: <Navigate to="/settings" replace /> },
        ],
      },
      // Legacy path with no subject.
      { path: "lectures", element: <Navigate to="/subjects" replace /> },
      // A saved tab or Recent entry can point at a route the app doesn't have.
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
];
