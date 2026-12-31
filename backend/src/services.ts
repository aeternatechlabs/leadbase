import type { PrismaClient } from "@leadbase/db";
import { plivoCallbackUrl } from "./webhooks/plivo-parse.js";
import { noIntegrations, type Integrations } from "./integrations/index.js";
import { createLogger, type Logger } from "./lib/logger.js";
import type { Mailer } from "./lib/mailer.js";
import { jobNames, type JobHandlers, type JobQueue } from "./lib/queue.js";
import { createActivityService } from "./modules/activity/service.js";
import { createAiCallService } from "./modules/ai-calls/service.js";
import { createBudgetService } from "./modules/budget/service.js";
import { createCompanyService } from "./modules/companies/service.js";
import { createColdEmailService } from "./modules/cold-email/service.js";
import { createConsentService } from "./modules/consent/service.js";
import { createContactService } from "./modules/contacts/service.js";
import { createNoticeService } from "./modules/dialer/notice.js";
import { createDialerService, type WebhookPaths } from "./modules/dialer/service.js";
import { createRecordingService } from "./modules/recordings/service.js";
import { createHandoffService } from "./modules/handoffs/service.js";
import { createImportService } from "./modules/import/service.js";
import { createKnowledgeService } from "./modules/knowledge/service.js";
import { createLeadService } from "./modules/leads/service.js";
import { createNotificationService } from "./modules/notifications/service.js";
import { createOperationsService } from "./modules/operations/service.js";
import { createSettingsService } from "./modules/settings/service.js";
import { createSalesRoutingService } from "./modules/sales-routing/service.js";
import { createPerformanceService } from "./modules/sourcing/performance.js";
import { createSourcingService } from "./modules/sourcing/service.js";
import {
  createUnifiedCampaigns,
  type CampaignFunds,
  type CampaignProvider,
} from "./modules/sourcing/unified/campaigns.js";
import { createUnifiedService } from "./modules/sourcing/unified/reporting.js";
import { createTemplateService } from "./modules/templates/service.js";
import { createViewService } from "./modules/views/service.js";
import { createWhatsappService } from "./modules/whatsapp/service.js";
import { createWebsiteFormProcessor } from "./webhooks/website-form.js";

export type ServiceDeps = {
  integrations?: Integrations;
  mailer?: Mailer;
  logger?: Logger;
  /** WEBHOOK_BASE_URL: the public base Vobiz calls back. Without it no team call is placed. */
  webhookBaseUrl?: string;
  /** {API_URL}/webhooks/apify/{APIFY_WEBHOOK_SECRET}; without it no Apify run starts. */
  apifyWebhookUrl?: string | null;
  /** Unified campaign paid dispatch adapter. Defaults to the deterministic fake. */
  campaignProvider?: CampaignProvider;
  /** Provider account funds check for unified campaigns. */
  campaignFunds?: () => Promise<CampaignFunds>;
  /**
   * The job queue jobs send follow-on jobs to (the reply flow's first reply and follow-up). A
   * getter, because the queue is built after the services. Without it, such a job fails loudly.
   */
  queue?: () => JobQueue;
  backupRequired?: boolean;
};

const noQueue = (): JobQueue => ({
  send: () => Promise.reject(new Error("No job queue is configured for these services.")),
});

/** The Apify run webhook URL (§11.5 step 3), or null when the secret is not set. */
export function apifyWebhookUrl(base: string | undefined, secret: string | undefined) {
  return base && secret ? `${base.replace(/\/$/, "")}/webhooks/apify/${secret}` : null;
}

/** The Vobiz callback URLs under the public base (§4.3). */
export function vobizUrls(base: string | undefined): WebhookPaths | null {
  if (!base) return null;
  const b = base.replace(/\/$/, "");
  return {
    answer: `${b}/webhooks/vobiz/answer`,
    hangup: `${b}/webhooks/vobiz/hangup`,
    status: `${b}/webhooks/vobiz/status`,
    recording: `${b}/webhooks/vobiz/recording`,
    notice: `${b}/webhooks/vobiz/notice`,
  };
}

/** Plivo webhook callbacks are kept separate from Vobiz's legacy paths. */
export function plivoUrls(base: string | undefined): WebhookPaths | null {
  if (!base) return null;
  try {
    return {
      answer: plivoCallbackUrl(base, "/webhooks/plivo/answer"),
      hangup: plivoCallbackUrl(base, "/webhooks/plivo/hangup"),
      status: plivoCallbackUrl(base, "/webhooks/plivo/status"),
      recording: plivoCallbackUrl(base, "/webhooks/plivo/recording"),
      notice: plivoCallbackUrl(base, "/webhooks/plivo/notice"),
    };
  } catch {
    return null;
  }
}

const noMail: Mailer = { send: () => Promise.resolve() };

/** Every CRM service, built once per process and shared by the API, the worker and tests. */
export function createServices(prisma: PrismaClient, deps: ServiceDeps = {}) {
  const integrations = deps.integrations ?? noIntegrations();
  const logger = deps.logger ?? createLogger("silent");
  const queue = deps.queue ?? noQueue;
  const settings = createSettingsService(prisma);
  const salesRouting = createSalesRoutingService(prisma);
  const notifications = createNotificationService(prisma);
  const consent = createConsentService(prisma, settings);
  const contacts = createContactService(prisma, consent);
  const budget = createBudgetService(prisma, { settings, notifications });
  const knowledge = createKnowledgeService(prisma);
  const handoffs = createHandoffService(prisma, {
    settings,
    notifications,
    mailer: deps.mailer ?? noMail,
  });
  const whatsapp = createWhatsappService(prisma, {
    settings,
    consent,
    budget,
    knowledge,
    handoffs,
    notifications,
    logger,
    queue,
    meta: integrations.meta,
    ai: integrations.ai,
    store: integrations.store,
  });
  const notice = createNoticeService({
    settings,
    store: integrations.store,
    tts: integrations.tts,
    logger,
  });
  const sourcing = createSourcingService(prisma, {
    settings,
    notifications,
    apify: integrations.apify,
    sarvam: integrations.sarvam,
    network: integrations.network,
    logger,
    webhookUrl: deps.apifyWebhookUrl ?? null,
    automaticAvailable: async () => {
      const provider =
        (await settings.dialer()).provider ?? integrations.humanCallProvider ?? "vobiz";
      return provider === "plivo"
        ? Boolean(integrations.plivo && plivoUrls(deps.webhookBaseUrl))
        : Boolean(integrations.vobiz && vobizUrls(deps.webhookBaseUrl));
    },
  });
  const templates = createTemplateService(prisma, { meta: integrations.meta });
  const operations = createOperationsService(prisma, {
    mailer: deps.mailer ?? noMail,
    queue,
    store: integrations.store,
    backupStore: integrations.backupStore ?? null,
    backupRequired: deps.backupRequired ?? false,
    syncTemplates: async () => {
      if (integrations.meta) await templates.sync();
    },
    budgetToday: () => budget.today(),
    budgetCheck: async (now) => {
      await budget.check(now);
      for (const { day, level, label, provider } of await budget.alertedDaily(now)) {
        await operations.alertAdmins(
          `${provider}.budget.${day}.${level}`,
          `${label} reached ${level}% of the daily budget`,
          "Review daily provider usage in Settings.",
          false,
        );
      }
      const human = await sourcing.checkBudgetAlerts(now);
      const email = await sourcing.emailBudget(now);
      const ai = await sourcing.aiBudget(now);
      for (const [operation, label, entry, level] of [
        ["human", "Human", human, human.level],
        [
          "email",
          "Cold email",
          email,
          email.usedUsd >= email.limitUsd ? 100 : email.usedUsd >= 0.8 * email.limitUsd ? 80 : 0,
        ],
        [
          "ai",
          "AI",
          ai,
          ai.usedUsd >= ai.limitUsd ? 100 : ai.usedUsd >= 0.8 * ai.limitUsd ? 80 : 0,
        ],
      ] as const) {
        const { usedUsd, limitUsd, month } = entry;
        if (level && (usedUsd || limitUsd))
          await operations.alertAdmins(
            operation + ".budget." + month + "." + String(level),
            label + " sourcing reached " + String(level) + "%",
            "Apify sourcing spend and reservations total $" +
              usedUsd.toFixed(2) +
              " against $" +
              limitUsd.toFixed(2) +
              ".",
            operation !== "human",
          );
      }
      const credits = await sourcing.apifyCreditBudget(now);
      if (credits?.level) {
        const { accountId, cycleStart, creditUsd, usedUsd, level } = credits;
        await operations.alertAdmins(
          `apify.credits.${accountId}.${cycleStart}.${level}`,
          `Apify plan credits reached ${level}%`,
          `Apify reports $${usedUsd.toFixed(2)} used of $${creditUsd.toFixed(2)} in included plan credits this billing cycle.`,
        );
      }
    },
    healthChecks: [
      {
        provider: "meta",
        configured: integrations.configured.meta,
        check: () =>
          integrations.meta?.health() ?? Promise.reject(new Error("Meta is not configured")),
      },
      {
        provider: "sarvam",
        configured: integrations.configured.sarvam,
        check: () =>
          integrations.sarvam?.health() ?? Promise.reject(new Error("Sarvam is not configured")),
      },
      {
        provider: "apify",
        configured: Boolean(integrations.configured.apify),
        check: () =>
          integrations.apify?.me() ?? Promise.reject(new Error("Apify is not configured")),
      },
    ],
  });
  return {
    integrations,
    get queue() {
      return queue();
    },
    coldEmail: createColdEmailService(prisma, {
      salesRouting,
      settings,
      consent,
      notifications,
      sourcing,
      operations,
    }),
    operations,
    notice,
    sourcing,
    unified: createUnifiedService(prisma, {
      settings,
      overviewWhere: (auth, query) => sourcing.overviewWhere(auth, query),
    }),
    unifiedCampaigns: createUnifiedCampaigns(prisma, {
      settings,
      provider: deps.campaignProvider,
      fundsProvider: deps.campaignFunds,
    }),
    performance: createPerformanceService(prisma, { settings }),
    dialer: createDialerService(prisma, {
      settings,
      consent,
      notifications,
      notice,
      vobiz: integrations.vobiz,
      plivo: integrations.plivo ?? null,
      selectedProvider: integrations.humanCallProvider ?? "vobiz",
      plivoMode: integrations.plivoMode ?? "test",
      plivoMaxLegs: integrations.plivoMaxLegs ?? 2,
      plivoOutboundCps: integrations.plivoOutboundCps ?? 1,
      store: integrations.store,
      logger,
      urls: vobizUrls(deps.webhookBaseUrl),
      plivoUrls: plivoUrls(deps.webhookBaseUrl),
    }),
    recordings: createRecordingService(prisma, { settings, store: integrations.store, logger }),
    settings,
    salesRouting,
    notifications,
    consent,
    contacts,
    companies: createCompanyService(prisma, contacts),
    leads: createLeadService(prisma, { consent, notifications }),
    activity: createActivityService(prisma, notifications, salesRouting),
    views: createViewService(prisma),
    imports: createImportService(prisma, consent),
    processWebsiteForm: createWebsiteFormProcessor(prisma, {
      consent,
      notifications,
      queue,
      salesRouting,
      settings,
    }),
    budget,
    knowledge,
    handoffs,
    whatsapp,
    templates,
    aiCalls: createAiCallService(prisma, {
      settings,
      consent,
      budget,
      notifications,
      salesRouting,
      sourcing,
      sarvam: integrations.sarvam,
      sarvamDnd: integrations.sarvamDnd,
      store: integrations.store,
      logger,
    }),
  };
}

export type Services = ReturnType<typeof createServices>;

export function jobHandlers(s: Services): JobHandlers {
  return {
    [jobNames.websiteForm]: s.processWebsiteForm,
    [jobNames.notifyDueTasks]: async () => {
      await s.activity.notifyDueTasks();
    },
    [jobNames.metaWebhook]: (data) => s.whatsapp.processEvent(data),
    [jobNames.escalateHandoffs]: async () => {
      await s.handoffs.escalateOverdue();
    },
    [jobNames.sarvamWebhook]: async (data) => {
      await s.aiCalls.processEvent(data);
    },
    [jobNames.aiCallSweep]: async () => {
      await s.aiCalls.sweepEvents();
      await s.aiCalls.sweepDnd();
      await s.aiCalls.sweepCohorts();
      await s.aiCalls.sweepRetries();
      await s.aiCalls.prepareProgrammes();
      await s.aiCalls.sweepLaunches();
      if (!s.integrations.sarvam) return;
      for (const c of await s.aiCalls.pendingMedia()) await s.aiCalls.fetchMedia(c.id);
    },
    [jobNames.vobizWebhook]: (data) => s.dialer.processEvent(data),
    [jobNames.dialerSweep]: async () => {
      await s.dialer.sweep();
    },
    [jobNames.recordingRetention]: async () => {
      await s.recordings.applyRetention();
      const recording = await s.settings.recording();
      await s.operations.retainWhatsappMedia(new Date(), recording.retentionDays);
      await s.operations.overdueDigest();
    },
    [jobNames.apifyWebhook]: (data) => s.sourcing.processWebhook(data),
    [jobNames.coldSend]: async () => {
      await s.coldEmail.send();
    },
    [jobNames.coldRead]: async () => {
      await s.coldEmail.read();
    },
    [jobNames.sourcingTick]: async () => {
      await s.sourcing.tick();
      await s.sourcing.settleCharges();
      await s.sourcing.backfillPhoneTypes();
      await s.sourcing.backfillDistricts();
      await s.dialer.expireManualAttempts();
    },
    [jobNames.whatsappFirstReply]: ({ leadId }) => s.whatsapp.sendFirstReply(leadId),
    [jobNames.whatsappFollowUp]: ({ leadId }) => s.whatsapp.sendFollowUp(leadId),
    [jobNames.whatsappAutoFailed]: ({ leadId, kind }) => s.whatsapp.markAutoFailed(leadId, kind),
    [jobNames.whatsappFlowFirstReply]: ({ flowId, attemptId }) =>
      s.whatsapp.sendFlowFirstReply(flowId, attemptId),
    [jobNames.whatsappFlowFollowUp]: ({ flowId, attemptId }) =>
      s.whatsapp.sendFlowFollowUp(flowId, attemptId),
    [jobNames.whatsappFlowFailed]: ({ flowId, attemptId }) =>
      s.whatsapp.markFlowFailed(flowId, attemptId),
    [jobNames.dailySummary]: async () => {
      await s.operations.dailySummary();
    },
    [jobNames.webhookRedrive]: async () => {
      await s.operations.redrive();
    },
    [jobNames.integrationsHealth]: async () => {
      await s.operations.health();
    },
    [jobNames.budgetsCheck]: async () => {
      await s.operations.budgets();
    },
    [jobNames.templatesSync]: async () => {
      await s.operations.templates();
    },
    [jobNames.backupsVerify]: async () => {
      await s.operations.backups();
    },
  };
}
