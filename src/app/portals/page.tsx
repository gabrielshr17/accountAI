import { AppHeader } from "@/components/AppHeader";
import { PortalsDirectory } from "@/components/PortalsDirectory";

export default function PortalsPage() {
  return (
    <>
      <AppHeader />
      <main className="mx-auto flex max-w-[1440px] flex-col gap-6 px-4 py-6 lg:px-8">
        <h1 className="section-bar !text-lg">Portales Gubernamentales</h1>
        <PortalsDirectory />
      </main>
    </>
  );
}
