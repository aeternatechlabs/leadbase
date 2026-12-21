import { Toaster as SonnerToaster, toast } from "sonner";

export { toast };

/**
 * Toasts keep dark message text on the white surface and show their tone through the icon and
 * border. Width is min(360px, viewport - 32px); messages wrap and stay dismissible.
 */
export function Toaster() {
  return (
    <SonnerToaster
      position="bottom-right"
      closeButton
      toastOptions={{
        classNames: {
          toast:
            "!w-[min(360px,calc(100vw-32px))] !rounded-card !border !border-border !bg-surface !text-text !shadow-popover !font-sans !text-sm !p-4",
          title: "!font-semibold !text-text",
          description: "!text-text-muted",
          success: "!border-success-border [&_[data-icon]]:!text-success",
          error: "!border-danger-border [&_[data-icon]]:!text-danger",
          warning: "!border-warning-border [&_[data-icon]]:!text-warning",
          info: "!border-info-border [&_[data-icon]]:!text-info",
          loading: "[&_[data-icon]]:!text-info",
        },
      }}
    />
  );
}
