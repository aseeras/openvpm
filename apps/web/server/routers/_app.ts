import { createRouter } from "../trpc";
import { authRouter } from "./auth";
import { clientsRouter } from "./clients";
import { patientsRouter } from "./patients";
import { appointmentsRouter } from "./appointments";
import { recentClinicalItemsRouter } from "./recent-clinical-items";
import { recordsRouter } from "./records";
import { billingRouter } from "./billing";
import { dashboardRouter } from "./dashboard";
import { whiteboardRouter } from "./whiteboard";
import { reportsRouter } from "./reports";
import { portalRouter } from "./portal";
import { settingsRouter } from "./settings";
import { communicationsRouter } from "./communications";
import { inventoryRouter } from "./inventory";
import { dataRouter } from "./data";
import { aiRouter } from "./ai";
import { holisticRouter } from "./holistic";
import { cardiologyRouter } from "./cardiology";
import { gaitRouter } from "./gait";
import { nutritionRouter } from "./nutrition";
import { visitRecordingsRouter } from "./visit-recordings";
import { telehealthRouter } from "./telehealth";
import { portalTelehealthRouter } from "./portal-telehealth";
import { portalSignInRouter } from "./portal-sign-in";
import { webhooksRouter } from "./webhooks";
import { notificationsRouter } from "./notifications";
import { encountersRouter } from "./encounters";
import { templatesRouter } from "./templates";
import { controlledSubstancesRouter } from "./controlled-substances";
import { insuranceRouter } from "./insurance";
import { apiKeysRouter } from "./api-keys";
import { dosingRouter } from "./dosing";
import { vitalsRouter } from "./vitals";
import { agentRouter } from "./agent";
import { treatmentPlansRouter } from "./treatment-plans";
import { wellnessRouter } from "./wellness";
import { waitlistRouter } from "./waitlist";
import { subscriptionRouter } from "./subscription";
import { adminRouter } from "./admin";
import { messagingRouter } from "./messaging";
import { textingAssistantRouter } from "./texting-assistant";
import { visitFollowUpsRouter } from "./visit-follow-ups";
import { bookingRouter } from "./booking";
import { careRemindersRouter } from "./care-reminders";
import { migrationArchiveRouter } from "./migration-archive";
import { visitTreatmentPlansRouter } from "./visit-treatment-plans";
import { recordsReleasesRouter } from "./records-releases";
import { recordsRequestsRouter } from "./records-requests";
import { textedFilesRouter } from "./texted-files";
import { checkInsRouter } from "./check-ins";
import { watchRouter } from "./watch";

export const appRouter = createRouter({
  auth: authRouter,
  clients: clientsRouter,
  patients: patientsRouter,
  appointments: appointmentsRouter,
  checkIns: checkInsRouter,
  watch: watchRouter,
  recentClinicalItems: recentClinicalItemsRouter,
  records: recordsRouter,
  billing: billingRouter,
  dashboard: dashboardRouter,
  whiteboard: whiteboardRouter,
  reports: reportsRouter,
  portal: portalRouter,
  settings: settingsRouter,
  communications: communicationsRouter,
  inventory: inventoryRouter,
  data: dataRouter,
  ai: aiRouter,
  holistic: holisticRouter,
  cardiology: cardiologyRouter,
  gait: gaitRouter,
  nutrition: nutritionRouter,
  visitRecordings: visitRecordingsRouter,
  telehealth: telehealthRouter,
  portalTelehealth: portalTelehealthRouter,
  portalSignIn: portalSignInRouter,
  webhooks: webhooksRouter,
  notifications: notificationsRouter,
  encounters: encountersRouter,
  templates: templatesRouter,
  controlledSubstances: controlledSubstancesRouter,
  insurance: insuranceRouter,
  apiKeys: apiKeysRouter,
  dosing: dosingRouter,
  vitals: vitalsRouter,
  agent: agentRouter,
  treatmentPlans: treatmentPlansRouter,
  wellness: wellnessRouter,
  waitlist: waitlistRouter,
  subscription: subscriptionRouter,
  admin: adminRouter,
  messaging: messagingRouter,
  textingAssistant: textingAssistantRouter,
  visitFollowUps: visitFollowUpsRouter,
  booking: bookingRouter,
  careReminders: careRemindersRouter,
  migrationArchive: migrationArchiveRouter,
  visitTreatmentPlans: visitTreatmentPlansRouter,
  recordsReleases: recordsReleasesRouter,
  recordsRequests: recordsRequestsRouter,
  textedFiles: textedFilesRouter,
});

export type AppRouter = typeof appRouter;
