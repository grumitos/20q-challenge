"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { useLayoutEffect, useRef, type CSSProperties } from "react";
import type { PlayerSnapshot, Wrapped2026, WrappedChampion, WrappedPlayer } from "../../lib/leaderboard";
import {
  championDisplayName,
  championIconUrl,
  championSplashUrl,
  championView,
  firstName,
  matchDetailsUrl,
  roleShares,
  winRateTone,
} from "../../lib/ui-format";
import { wrappedTimeEquivalents } from "../../lib/wrapped-equivalents";
import { ExternalIcon } from "./icons";
import { Avatar, ChampionBars, RoleBarList } from "./primitives";

export const WRAPPED_TITLE = "Wrapped 2026";

const MONTHS = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
] as const;
const WEEKDAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"] as const;
const NUMBER_FORMAT = new Intl.NumberFormat("es-PE");

/** Mirror of the CSS entrance rhythm, so the numbers start as the card lands. */
const CARD_DELAY_MS = 200;
const CARD_STEP_MS = 40;
const COUNT_DURATION_MS = 900;

function formatCount(value: number) {
  return NUMBER_FORMAT.format(Math.max(0, Math.round(value)));
}

function plural(count: number, singular: string, many: string) {
  return Math.round(count) === 1 ? singular : many;
}

function formatHours(seconds: number) {
  return formatCount(seconds / 3600);
}

function formatLongDuration(seconds: number) {
  const safe = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(safe / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours} h ${String(rest).padStart(2, "0")} min` : `${hours} h`;
}

function formatPercent(value: number) {
  return `${value.toFixed(1)}%`;
}

function formatOneDecimal(value: number) {
  return value.toFixed(1);
}

function formatStreak(value: number) {
  return `${formatCount(value)}V`;
}

function formatKills(value: number) {
  return `${formatCount(value)} kills`;
}

function kdaValue(kills: number, deaths: number, assists: number) {
  return (kills + assists) / Math.max(1, deaths);
}

/**
 * A number that climbs to its value when the view opens, and to its new value
 * when a refresh moves it. Direct DOM writes keep a roster of counters cheap;
 * the settled figure's width is frozen on the live inline-block so the row
 * never shifts while the digits climb. There is only one text node: no ghost
 * copy and no hidden twin, so copied text and assistive tech read it once.
 */
function AnimatedNumber({ value, format, delay = 0, duration = COUNT_DURATION_MS }: {
  value: number;
  format: (value: number) => string;
  delay?: number;
  duration?: number;
}) {
  const live = useRef<HTMLSpanElement>(null);
  const from = useRef(0);
  const formatRef = useRef(format);

  useLayoutEffect(() => {
    formatRef.current = format;
  });

  useLayoutEffect(() => {
    const node = live.current;
    if (!node) return;
    const start = from.current;
    const finish = () => {
      from.current = value;
      node.textContent = formatRef.current(value);
    };
    // Measure the settled text in the live node before paint, then keep at
    // least that width while it climbs from its previous value.
    const previous = node.textContent;
    node.style.minWidth = "";
    node.textContent = formatRef.current(value);
    const settledWidth = node.getBoundingClientRect().width;
    node.style.minWidth = `${settledWidth}px`;
    node.textContent = previous ?? formatRef.current(start);
    if (start === value || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      finish();
      return;
    }
    let frame = 0;
    const began = performance.now() + delay;
    const step = (now: number) => {
      if (now < began) {
        frame = requestAnimationFrame(step);
        return;
      }
      const progress = Math.min(1, (now - began) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = start + (value - start) * eased;
      from.current = current;
      node.textContent = formatRef.current(current);
      if (progress < 1) frame = requestAnimationFrame(step);
      else finish();
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value, delay, duration]);

  return <span ref={live} className="countup">{format(0)}</span>;
}

/** One of a player's year totals with its share of the group's same total. */
function ShareCell({ label, value, total, delay }: {
  label: string;
  value: number;
  total: number;
  delay: number;
}) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className="mono">
        <b><AnimatedNumber value={value} format={formatCount} delay={delay} /></b>
        <small>
          {total > 0 ? (
            <>
              <AnimatedNumber value={(value / total) * 100} format={formatPercent} delay={delay + 25} />
              <span className="sr-only"> del total del grupo</span>
            </>
          ) : "—"}
        </small>
      </dd>
    </div>
  );
}

function ChampionChip({ champion, version, label, tone }: {
  champion: WrappedChampion;
  version: string;
  label: string;
  tone?: "worst";
}) {
  const name = championDisplayName({ id: champion.id, name: champion.name });
  const winRate = Math.round((champion.wins / Math.max(1, champion.games)) * 100);
  return (
    <span className={`wrapped__champ${tone ? ` is-${tone}` : ""}`}>
      <span className="portrait" style={{ width: 24, height: 24 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={championIconUrl(version, champion.id)} alt="" width={24} height={24} loading="lazy" decoding="async" />
      </span>
      <span className="wrapped__champ-copy">
        <span className="wrapped__champ-top">
          <b translate="no">{name}</b>
          <small className="mono">{champion.games}p · {winRate}%</small>
        </span>
        <small className="wrapped__champ-label">{label}</small>
      </span>
    </span>
  );
}

/** The year's favourite, best and worst champions, folded into one chip when they repeat. */
function ChampionSet({ entry, version }: { entry: WrappedPlayer; version: string }) {
  const { mostPlayed, best, worst } = entry;
  if (!mostPlayed && !best && !worst) return null;
  const mostIsBest = mostPlayed !== null && best !== null && mostPlayed.id === best.id;
  const mostIsWorst = mostPlayed !== null && worst !== null && mostPlayed.id === worst.id;
  return (
    <div className="wrapped__champs">
      {mostIsBest ? (
        <ChampionChip champion={mostPlayed} version={version} label="Más jugado y mejor" />
      ) : mostIsWorst ? (
        <ChampionChip champion={mostPlayed} version={version} label="Más jugado y peor" tone="worst" />
      ) : mostPlayed ? (
        <ChampionChip champion={mostPlayed} version={version} label="Más jugado" />
      ) : null}
      {best && !mostIsBest ? <ChampionChip champion={best} version={version} label="Mejor campeón" /> : null}
      {worst && !mostIsWorst ? <ChampionChip champion={worst} version={version} label="Peor campeón" tone="worst" /> : null}
    </div>
  );
}

function WrappedPlayerCard({ entry, player, version, place, maxDurationSeconds, totals, duoName }: {
  entry: WrappedPlayer;
  player: PlayerSnapshot | undefined;
  version: string;
  place: number;
  maxDurationSeconds: number;
  totals: Pick<Wrapped2026["totals"], "kills" | "deaths" | "assists">;
  duoName: string | null;
}) {
  const mainRole = roleShares(entry.roles)[0];
  const equivalents = wrappedTimeEquivalents(entry.durationSeconds);
  const duo = entry.duo ?? null;
  const duoWinRate = duo ? (duo.wins / Math.max(1, duo.games)) * 100 : 0;
  const name = player ? firstName(player.gameName) : entry.playerId;
  const winRate = entry.games > 0 ? (entry.wins / entry.games) * 100 : 0;
  const winRateLabel = winRateTone(winRate, entry.games, 1);
  const share = maxDurationSeconds > 0 ? Math.max(0, Math.min(100, Math.round((entry.durationSeconds / maxDurationSeconds) * 100))) : 0;
  const lead = place === 1;
  const podium = place === 2 || place === 3;
  const splash = lead || podium ? entry.mostPlayed?.id ?? entry.best?.id ?? entry.worst?.id ?? null : null;
  const className = `wrapped__player${lead ? " is-lead" : podium ? ` is-podium place-${place}` : ""}`;
  const baseDelay = CARD_DELAY_MS + (place - 1) * CARD_STEP_MS;
  const bestGame = entry.bestGame;
  const bestGameHref = bestGame ? matchDetailsUrl(bestGame.matchId) : null;
  const bestChampion = bestGame ? championDisplayName({ id: bestGame.championId, name: bestGame.championName }) : null;
  const bestGameTitle = bestGame && bestChampion
    ? `${bestChampion} · ${bestGame.kills}/${bestGame.deaths}/${bestGame.assists} · ${bestGame.won ? "Victoria" : "Derrota"} · Abrir en League of Graphs`
    : undefined;
  const bestGameLabel = bestGame && bestChampion
    ? `Mejor partida de ${name}: ${bestGame.kills} kills con ${bestChampion}, ${bestGame.kills}/${bestGame.deaths}/${bestGame.assists}, ${bestGame.won ? "victoria" : "derrota"}. Abrir en League of Graphs`
    : undefined;
  return (
    <article className={className} style={{ "--wrapped-order": place - 1 } as CSSProperties}>
      {splash ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="wrapped__player-art" src={championSplashUrl(splash)} alt="" aria-hidden="true" loading="lazy" decoding="async" />
      ) : null}
      <div className="wrapped__player-head">
        <span className="wrapped__place mono">#{place}</span>
        {player ? <Avatar player={player} version={version} size={lead ? 42 : podium ? 40 : 34} className="wrapped__avatar" /> : null}
        <h3 className="wrapped__who">
          <strong translate="no">{name}</strong>
          {mainRole ? <small>{mainRole.label} · {mainRole.share}%</small> : null}
        </h3>
        <span className="wrapped__time">
          <small className="wrapped__time-label">Tiempo jugado</small>
          <b className="mono"><AnimatedNumber value={entry.durationSeconds} format={formatHours} delay={baseDelay} /><small> h</small></b>
        </span>
      </div>
      <span className="wrapped__volume" aria-hidden="true"><i style={{ width: `${share}%` }} /></span>
      <dl className="wrapped__player-stats">
        <div>
          <dt>Partidas</dt>
          <dd className="mono"><AnimatedNumber value={entry.games} format={formatCount} delay={baseDelay + 40} /></dd>
        </div>
        <div>
          <dt>Winrate</dt>
          <dd className={`mono tone-${winRateLabel}`}>
            {entry.games > 0
              ? <AnimatedNumber value={winRate} format={formatPercent} delay={baseDelay + 80} />
              : "—"}
          </dd>
        </div>
        <div>
          <dt>KDA</dt>
          <dd className="mono"><AnimatedNumber value={kdaValue(entry.kills, entry.deaths, entry.assists)} format={formatOneDecimal} delay={baseDelay + 120} /></dd>
        </div>
      </dl>
      <dl
        className="wrapped__totals"
        aria-label={`Kills, muertes y asistencias de ${name} y su aporte al total del grupo`}
        title={`Aporte de ${name} al total del grupo · porcentaje del conteo global`}
      >
        <ShareCell label="Kills" value={entry.kills} total={totals.kills} delay={baseDelay + 140} />
        <ShareCell label="Muertes" value={entry.deaths} total={totals.deaths} delay={baseDelay + 175} />
        <ShareCell label="Asistencias" value={entry.assists} total={totals.assists} delay={baseDelay + 210} />
      </dl>
      <dl className="wrapped__details">
        <div>
          <dt>K/D/A por partida</dt>
          <dd className="mono">
            {entry.games > 0 ? (
              <>
                <AnimatedNumber value={entry.kills / entry.games} format={formatOneDecimal} delay={baseDelay + 160} />
                {" / "}
                <AnimatedNumber value={entry.deaths / entry.games} format={formatOneDecimal} delay={baseDelay + 190} />
                {" / "}
                <AnimatedNumber value={entry.assists / entry.games} format={formatOneDecimal} delay={baseDelay + 220} />
              </>
            ) : "—"}
          </dd>
        </div>
        <div>
          <dt>Dur. media</dt>
          <dd className="mono">
            {entry.games > 0
              ? <AnimatedNumber value={entry.durationSeconds / entry.games} format={formatLongDuration} delay={baseDelay + 250} />
              : "—"}
          </dd>
        </div>
        <div>
          <dt>Mejor racha</dt>
          <dd className="mono"><AnimatedNumber value={entry.bestWinStreak} format={formatStreak} delay={baseDelay + 280} /></dd>
        </div>
        <div>
          <dt>Mejor partida</dt>
          <dd className="mono">
            {bestGameHref && bestGame ? (
              <a
                className="wrapped__link"
                href={bestGameHref}
                target="_blank"
                rel="noreferrer"
                title={bestGameTitle}
                aria-label={bestGameLabel}
              >
                <AnimatedNumber value={bestGame.kills} format={formatKills} delay={baseDelay + 310} />
                <ExternalIcon size={11} />
              </a>
            ) : (
              <AnimatedNumber value={bestGame?.kills ?? entry.bestKills} format={formatKills} delay={baseDelay + 310} />
            )}
          </dd>
        </div>
      </dl>
      <p className="wrapped__feats">
        <span><b className="mono"><AnimatedNumber value={entry.cleanGames} format={formatCount} delay={baseDelay + 340} /></b> sin morir</span>
        <span><b className="mono"><AnimatedNumber value={entry.tenKillGames} format={formatCount} delay={baseDelay + 370} /></b> con 10+ kills</span>
        <span><b className="mono"><AnimatedNumber value={entry.championPool} format={formatCount} delay={baseDelay + 400} /></b> campeones</span>
      </p>
      <div className="wrapped__notes">
        {duo && duoName ? (
          <p
            className="wrapped__duo"
            title={`Dupla más frecuente de ${name} en 2026: ${duoName}, ${duo.games} ${plural(duo.games, "partida", "partidas")} juntos, ${formatPercent(duoWinRate)} de victorias`}
          >
            Dupla más frecuente: <b translate="no">{duoName}</b>{" "}
            <span className="mono">· {formatCount(duo.games)} p · {formatPercent(duoWinRate)}</span>
          </p>
        ) : (
          <p className="wrapped__duo">Sin dupla frecuente en 2026</p>
        )}
        <p
          className="wrapped__equiv"
          title={`Sus ${formatHours(entry.durationSeconds)} h equivalen a ${formatOneDecimal(equivalents.days)} días seguidos de juego o a leer El Principito ${formatCount(equivalents.principitoReads)} ${plural(equivalents.principitoReads, "vez", "veces")} (96 páginas · 2 min por página)`}
        >
          <span className="wrapped__equiv-time">
            <b className="mono"><AnimatedNumber value={equivalents.days} format={formatOneDecimal} delay={baseDelay + 430} /></b>{" "}
            {plural(Math.round(equivalents.days * 10) / 10, "día seguido", "días seguidos")} de juego
          </span>{" "}
          <span className="wrapped__equiv-work">
            o leer <cite>El Principito</cite>{" "}
            <b className="mono"><AnimatedNumber value={equivalents.principitoReads} format={formatCount} delay={baseDelay + 460} /></b>{" "}
            {plural(equivalents.principitoReads, "vez", "veces")}
          </span>
        </p>
      </div>
      <ChampionSet entry={entry} version={version} />
    </article>
  );
}

/**
 * The 2026 year in review as its own full-screen view behind the door, like
 * Los Juegos de Gaspi: a sticky bar to leave, then the cover, the year's two
 * meta panels and the roster by time played.
 */
export function WrappedDialog({ open, wrapped, standings, version, onOpenChange }: {
  open: boolean;
  wrapped: Wrapped2026;
  standings: readonly PlayerSnapshot[];
  version: string;
  onOpenChange: (open: boolean) => void;
}) {
  const { totals, time } = wrapped;
  const topChampions = wrapped.topChampions.map((champion) => championView(champion));
  const coverChampion = topChampions[0];
  const roster = new Map(standings.map((player) => [player.id, player]));
  const maxDurationSeconds = Math.max(0, ...wrapped.players.map((entry) => entry.durationSeconds));
  const peakMonth = time.peakMonth ? MONTHS[time.peakMonth.month - 1] ?? "—" : "—";
  const peakWeekday = time.peakWeekday ? WEEKDAYS[time.peakWeekday.weekday] ?? "—" : "—";
  const peakHour = time.peakHour ? `${String(time.peakHour.hour).padStart(2, "0")}:00` : "—";
  const longestHref = totals.longestMatchId ? matchDetailsUrl(totals.longestMatchId) : null;
  const equivalents = wrappedTimeEquivalents(totals.durationSeconds);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="wrapped-overlay" />
        <Dialog.Content
          className="wrapped-dialog"
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            document.querySelector<HTMLElement>(".topbar .gaspi-button")?.focus();
          }}
        >
          <header className="wrapped__bar">
            <div className="wrapped__bar-inner shell">
              <span className="wrapped__bar-mark mono" aria-hidden="true">W</span>
              <Dialog.Title className="wrapped__title">Wrapped 2026</Dialog.Title>
              <span className="wrapped__bar-meta">20Q Challenge · Solo/Duo LAS</span>
              <Dialog.Close className="wrapped__close">
                Volver al ranking <kbd aria-hidden="true">Esc</kbd>
              </Dialog.Close>
            </div>
          </header>
          <div className="wrapped__content shell">
            <section className="board wrapped__board" aria-label="Resumen del año 2026">
              <div className="wrapped__hero">
                {coverChampion ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className="wrapped__hero-art" src={championSplashUrl(coverChampion.id)} alt="" aria-hidden="true" decoding="async" fetchPriority="high" />
                ) : null}
                <div className="wrapped__hero-lead">
                  <dl className="wrapped__hero-stats">
                    <div>
                      <dt>Tiempo de juego</dt>
                      <dd className="mono"><AnimatedNumber value={totals.durationSeconds} format={formatHours} delay={60} /><small> h</small></dd>
                    </div>
                    <div>
                      <dt>Partidas</dt>
                      <dd className="mono"><AnimatedNumber value={totals.games} format={formatCount} delay={120} /></dd>
                    </div>
                  </dl>
                  <p className="wrapped__combat">
                    KDA del grupo{" "}
                    <b className="mono"><AnimatedNumber value={kdaValue(totals.kills, totals.deaths, totals.assists)} format={formatOneDecimal} delay={180} /></b>
                    <span className="wrapped__combat-sep" aria-hidden="true"> · </span>
                    K / D / A{" "}
                    <b className="mono">
                      <AnimatedNumber value={totals.kills} format={formatCount} delay={210} />
                      {" / "}
                      <AnimatedNumber value={totals.deaths} format={formatCount} delay={240} />
                      {" / "}
                      <AnimatedNumber value={totals.assists} format={formatCount} delay={270} />
                    </b>
                    <span className="wrapped__combat-sep" aria-hidden="true"> · </span>
                    Duración media{" "}
                    <b className="mono">
                      {totals.games > 0
                        ? <AnimatedNumber value={totals.durationSeconds / totals.games} format={formatLongDuration} delay={300} />
                        : "—"}
                    </b>
                  </p>
                </div>
                <section className="wrapped__rhythm" aria-label="Ritmo del año">
                  <div className="section-label"><span>Ritmo del año</span></div>
                  <dl className="wrapped__rhythm-grid">
                    <div>
                      <dt>Mes más intenso</dt>
                      <dd>
                        {peakMonth}
                        {time.peakMonth ? <small className="mono"> · <AnimatedNumber value={time.peakMonth.games} format={formatCount} delay={340} /> p</small> : null}
                      </dd>
                    </div>
                    <div>
                      <dt>Día más jugado</dt>
                      <dd>
                        {peakWeekday}
                        {time.peakWeekday ? <small className="mono"> · <AnimatedNumber value={time.peakWeekday.games} format={formatCount} delay={370} /> p</small> : null}
                      </dd>
                    </div>
                    <div>
                      <dt>Hora pico</dt>
                      <dd>
                        <span className="mono">{peakHour}</span>
                        {time.peakHour ? <small className="mono"> · <AnimatedNumber value={time.peakHour.games} format={formatCount} delay={400} /> p</small> : null}
                      </dd>
                    </div>
                    <div>
                      <dt>Partida más larga</dt>
                      <dd className="mono">
                        {longestHref ? (
                          <a
                            className="wrapped__link"
                            href={longestHref}
                            target="_blank"
                            rel="noreferrer"
                            title="Partida más larga de 2026 · Abrir en League of Graphs"
                            aria-label={`Partida más larga de 2026: ${formatLongDuration(totals.longestDurationSeconds)}. Abrir en League of Graphs`}
                          >
                            <AnimatedNumber value={totals.longestDurationSeconds} format={formatLongDuration} delay={430} />
                            <ExternalIcon size={11} />
                          </a>
                        ) : (
                          <AnimatedNumber value={totals.longestDurationSeconds} format={formatLongDuration} delay={430} />
                        )}
                      </dd>
                    </div>
                  </dl>
                </section>
              </div>

              <div className="wrapped__meta">
                <section className="wrapped__panel" aria-label="Campeones del año">
                  <div className="section-label">
                    <span>Campeones más jugados</span>
                    <span>Por partidas</span>
                  </div>
                  <ChampionBars champions={topChampions} version={version} label="Campeones más jugados de 2026" />
                </section>
                <section className="wrapped__panel" aria-label="Roles del año">
                  <div className="section-label">
                    <span>Roles</span>
                    <span>Por partidas</span>
                  </div>
                  <RoleBarList roleCounts={wrapped.roles} label="Roles jugados en 2026" />
                </section>
              </div>

              <section className="wrapped__equivalents" aria-label="Equivalencias del tiempo jugado">
                <div className="wrapped__equivalents-pace">
                  <div className="section-label">
                    <span>Tiempo jugado</span>
                    <span>Sin pausas</span>
                  </div>
                  <p className="wrapped__equivalents-days">
                    <b className="mono"><AnimatedNumber value={equivalents.days} format={formatOneDecimal} delay={180} /></b>{" "}
                    <span>{plural(Math.round(equivalents.days * 10) / 10, "día seguido", "días seguidos")} de juego</span>
                  </p>
                  <p className="wrapped__equivalents-pace-note">
                    o <b className="mono"><AnimatedNumber value={equivalents.hoursPerDay} format={formatOneDecimal} delay={210} /></b> h al día durante todo 2026.
                  </p>
                </div>
                <div className="wrapped__equivalents-body">
                  <div className="section-label">
                    <span>El tiempo, en otras unidades</span>
                    <span>Fuera de la Grieta</span>
                  </div>
                  <p className="wrapped__equivalents-lead">
                    Las <b className="mono"><AnimatedNumber value={totals.durationSeconds} format={formatHours} delay={230} /> h</b> del grupo alcanzan para…
                  </p>
                  <dl className="wrapped__equivalents-grid">
                    <div title={`${formatCount(equivalents.principitoReads)} ${plural(equivalents.principitoReads, "lectura completa", "lecturas completas")} de El Principito (96 páginas a 2 min por página)`}>
                      <dt>Leer</dt>
                      <dd>
                        <b className="mono wrapped__equivalents-number"><AnimatedNumber value={equivalents.principitoReads} format={formatCount} delay={260} /></b>
                        <span className="wrapped__equivalents-unit">{plural(equivalents.principitoReads, "vez", "veces")}</span>
                        <span className="wrapped__equivalents-work"><cite>El Principito</cite></span>
                        <small className="wrapped__equivalents-note">96 páginas · 2 min por página</small>
                      </dd>
                    </div>
                    <div title={`${formatCount(equivalents.shrekViewings)} ${plural(equivalents.shrekViewings, "función", "funciones")} de Shrek (2001), 90 min cada una`}>
                      <dt>Ver</dt>
                      <dd>
                        <b className="mono wrapped__equivalents-number"><AnimatedNumber value={equivalents.shrekViewings} format={formatCount} delay={290} /></b>
                        <span className="wrapped__equivalents-unit">{plural(equivalents.shrekViewings, "vez", "veces")}</span>
                        <span className="wrapped__equivalents-work"><cite>Shrek</cite></span>
                        <small className="wrapped__equivalents-note">90 min por película</small>
                      </dd>
                    </div>
                    <div title={`${formatCount(equivalents.arcaneRuns)} ${plural(equivalents.arcaneRuns, "maratón completo", "maratones completos")} de Arcane (18 episodios, 12 h 38 min)`}>
                      <dt>Maratonear</dt>
                      <dd>
                        <b className="mono wrapped__equivalents-number"><AnimatedNumber value={equivalents.arcaneRuns} format={formatCount} delay={320} /></b>
                        <span className="wrapped__equivalents-unit">{plural(equivalents.arcaneRuns, "vez", "veces")}</span>
                        <span className="wrapped__equivalents-work"><cite>Arcane completa</cite></span>
                        <small className="wrapped__equivalents-note">18 episodios · 12 h 38 min</small>
                      </dd>
                    </div>
                    <div title={`${formatCount(equivalents.thrillerListens)} ${plural(equivalents.thrillerListens, "escucha completa", "escuchas completas")} de Thriller (1982), 42 min 19 s`}>
                      <dt>Escuchar</dt>
                      <dd>
                        <b className="mono wrapped__equivalents-number"><AnimatedNumber value={equivalents.thrillerListens} format={formatCount} delay={350} /></b>
                        <span className="wrapped__equivalents-unit">{plural(equivalents.thrillerListens, "vez", "veces")}</span>
                        <span className="wrapped__equivalents-work"><cite>Thriller</cite></span>
                        <small className="wrapped__equivalents-note">42 min 19 s por álbum</small>
                      </dd>
                    </div>
                  </dl>
                </div>
              </section>

              <section className="wrapped__players" aria-label="Jugadores en 2026">
                <div className="section-label">
                  <span>Jugadores</span>
                  <span>Por tiempo jugado</span>
                </div>
                <div className="wrapped__grid">
                  {wrapped.players.map((entry, index) => {
                    const duo = entry.duo ?? null;
                    const duoName = duo
                      ? firstName(roster.get(duo.playerId)?.gameName ?? duo.playerId)
                      : null;
                    return (
                      <WrappedPlayerCard
                        key={entry.playerId}
                        entry={entry}
                        player={roster.get(entry.playerId)}
                        version={version}
                        place={index + 1}
                        maxDurationSeconds={maxDurationSeconds}
                        totals={totals}
                        duoName={duoName}
                      />
                    );
                  })}
                </div>
              </section>
            </section>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
