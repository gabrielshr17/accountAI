"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Search } from "lucide-react";
import { ApiClient } from "@/lib/apiClient";
import { browserStorage, loadRecents, moveHighlight, pickSuggestions, suggestionHeading, type HighlightMove } from "@/lib/searchSuggestions";
import type { ClientSummary } from "@/lib/types";

const LISTBOX_ID = "header-search-listbox";
const HEADING_ID = "header-search-heading";

function optionId(index: number): string {
  return `header-search-option-${index}`;
}

function isTextTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

function isModalOpen(): boolean {
  return document.querySelector('[aria-modal="true"]') !== null;
}

function isPlainLeftClick(event: MouseEvent<HTMLElement>): boolean {
  return event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
}

function clientIdFromPath(pathname: string | null): string | null {
  const match = /^\/clients\/([^/]+)$/.exec(pathname ?? "");
  return match ? match[1] : null;
}

export function HeaderSearch({ confirmLeave }: { confirmLeave?: () => boolean }) {
  const router = useRouter();
  const currentClientId = clientIdFromPath(usePathname());
  const [query, setQuery] = useState("");
  const [clients, setClients] = useState<ClientSummary[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const [recents, setRecents] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    ApiClient.listClients()
      .then(setClients)
      .catch((error) => console.error("header search unavailable", error));
  }, []);

  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      const isPaletteKey = event.key.toLowerCase() === "k" && (event.ctrlKey || event.metaKey);
      const isSlash = event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey && !isTextTarget(event.target);
      if (!isPaletteKey && !isSlash) return;
      if (isModalOpen()) return;
      event.preventDefault();
      inputRef.current?.focus();
      openSearch();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (highlight >= 0) document.getElementById(optionId(highlight))?.scrollIntoView({ block: "nearest" });
  }, [highlight]);

  const hasQuery = query.trim().length > 0;
  const results = pickSuggestions(clients, recents, query);
  const heading = suggestionHeading(query, recents, clients);
  const listVisible = searchOpen && (hasQuery || results.length > 0);
  const activeIndex = highlight >= 0 && highlight < results.length ? highlight : -1;

  function openSearch(): void {
    setRecents(loadRecents(browserStorage()));
    setSearchOpen(true);
  }

  function closeSearch(): void {
    setSearchOpen(false);
    setHighlight(-1);
  }

  function choose(client: ClientSummary): void {
    if (client.id !== currentClientId) {
      if (confirmLeave && !confirmLeave()) {
        inputRef.current?.focus();
        setSearchOpen(true);
        return;
      }
      router.push(`/clients/${client.id}`);
    }
    setQuery("");
    closeSearch();
    inputRef.current?.blur();
  }

  function move(direction: HighlightMove): void {
    setHighlight(moveHighlight(activeIndex, results.length, direction));
  }

  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (searchOpen) move("next");
        else openSearch();
        break;
      case "ArrowUp":
        event.preventDefault();
        if (searchOpen) move("previous");
        else openSearch();
        break;
      case "Home":
      case "End":
        if (searchOpen && activeIndex >= 0) {
          event.preventDefault();
          move(event.key === "Home" ? "first" : "last");
        }
        break;
      case "Enter": {
        if (event.nativeEvent.isComposing) break;
        const target = results[activeIndex >= 0 ? activeIndex : 0];
        if (searchOpen && target) {
          event.preventDefault();
          choose(target);
        }
        break;
      }
      case "Escape":
        if (searchOpen) closeSearch();
        else setQuery("");
        break;
      case "Tab":
        closeSearch();
        break;
    }
  }

  return (
    <div className="relative order-3 w-full lg:order-none lg:w-[420px]">
      <div className="field flex items-center gap-2.5 !px-3.5 !py-0 lg:!py-2">
        <Search size={14} className="shrink-0 text-muted" />
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded={listVisible}
          aria-controls={listVisible && results.length > 0 ? LISTBOX_ID : undefined}
          aria-autocomplete="list"
          aria-activedescendant={listVisible && activeIndex >= 0 ? optionId(activeIndex) : undefined}
          aria-label="Buscar cliente"
          autoComplete="off"
          className="min-h-11 min-w-0 flex-1 bg-transparent text-xs lg:min-h-0 font-normal outline-none placeholder:text-muted"
          placeholder="Buscar cliente por RNC, Cédula o Razón Social..."
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setHighlight(-1);
            setSearchOpen(true);
          }}
          onFocus={openSearch}
          onBlur={closeSearch}
          onClick={() => setSearchOpen(true)}
          onKeyDown={onSearchKeyDown}
        />
        <kbd
          aria-hidden="true"
          className="hidden h-5 min-w-5 items-center justify-center rounded border border-line bg-surface px-1.5 font-mono text-[11px] font-bold text-muted lg:inline-flex"
        >
          /
        </kbd>
      </div>
      {listVisible && (
        <div className="absolute left-0 right-0 top-full z-40 mt-1 overflow-hidden rounded-lg border border-line bg-card shadow-xl">
          {results.length === 0 && <div className="p-3 text-sm text-muted">Sin resultados</div>}
          {results.length > 0 && (
            <>
              <div id={HEADING_ID} className="px-3 pb-1 pt-2 text-[11px] font-bold uppercase text-muted">
                {heading}
              </div>
              <ul id={LISTBOX_ID} role="listbox" aria-labelledby={HEADING_ID} className="max-h-80 overflow-y-auto">
                {results.map((c, index) => (
                  <li
                    key={c.id}
                    id={optionId(index)}
                    role="option"
                    aria-selected={index === activeIndex}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setHighlight(index)}
                    className={index === activeIndex ? "bg-surface" : ""}
                  >
                    <Link
                      href={`/clients/${c.id}`}
                      tabIndex={-1}
                      onClick={(e) => {
                        if (!isPlainLeftClick(e)) return;
                        e.preventDefault();
                        choose(c);
                      }}
                      className="flex min-h-11 cursor-pointer items-center justify-between gap-3 px-3 py-2"
                    >
                      <span className="truncate font-semibold">{c.name}</span>
                      <span className="font-mono text-xs text-muted">{c.rnc}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}
