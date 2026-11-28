import type { PrismaClient } from "@leadbase/db";
import { jobNames, type JobHandlers } from "./lib/queue.js";
import { createActivityService } from "./modules/activity/service.js";
import { createCompanyService } from "./modules/companies/service.js";
import { createConsentService } from "./modules/consent/service.js";
import { createContactService } from "./modules/contacts/service.js";
import { createImportService } from "./modules/import/service.js";
import { createLeadService } from "./modules/leads/service.js";
import { createNotificationService } from "./modules/notifications/service.js";
import { createSettingsService } from "./modules/settings/service.js";
import { createViewService } from "./modules/views/service.js";
import { createWebsiteFormProcessor } from "./webhooks/website-form.js";

/** Every CRM service, built once per process and shared by the API, the worker and tests. */
export function createServices(prisma: PrismaClient) {
  const settings = createSettingsService(prisma);
  const notifications = createNotificationService(prisma);
  const consent = createConsentService(prisma, settings);
  const contacts = createContactService(prisma, consent);
  return {
    settings,
    notifications,
    consent,
    contacts,
    companies: createCompanyService(prisma, contacts),
    leads: createLeadService(prisma, { consent, notifications }),
    activity: createActivityService(prisma, notifications),
    views: createViewService(prisma),
    imports: createImportService(prisma, consent),
    processWebsiteForm: createWebsiteFormProcessor(prisma, { consent, notifications }),
  };
}

export type Services = ReturnType<typeof createServices>;

export function jobHandlers(s: Services): JobHandlers {
  return {
    [jobNames.websiteForm]: s.processWebsiteForm,
    [jobNames.notifyDueTasks]: async () => {
      await s.activity.notifyDueTasks();
    },
  };
}
