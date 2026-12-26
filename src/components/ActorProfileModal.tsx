import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Film, Loader2, Users, X } from 'lucide-react';
import type { MediaContent } from '../types';
import { StandardPoster } from './StandardPoster';
import {
  getCastImageSrc,
  getNextImageLoadStage,
  type ImageLoadStage,
} from '../utils/imageFallback';

export interface ProfilePerson {
  actorId?: string;
  name: string;
  slug?: string;
  roles?: string[];
  photoUrl?: string;
  bio?: string;
  imageSource?: string;
  imageAttribution?: string;
  imageRights?: string;
  creditsCount?: number;
  rank?: number;
  isPinnedRank1?: boolean;
  wikidataId?: string;
  imdbId?: string;
}

function getInitials(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export const ActorPortrait: React.FC<{
  name: string;
  photoUrl?: string;
  className?: string;
  roundedClass?: string;
  textClass?: string;
}> = ({
  name,
  photoUrl,
  className = 'h-20 w-20',
  roundedClass = 'rounded-2xl',
  textClass = 'text-lg sm:text-xl',
}) => {
  const [stage, setStage] = useState<ImageLoadStage>('direct');
  useEffect(() => {
    setStage('direct');
  }, [photoUrl]);

  const src = getCastImageSrc(photoUrl, stage);

  if (!src || stage === 'failed') {
    return (
      <div
        className={`${className} ${roundedClass} bg-gradient-to-br from-[#0F2442] to-[#0A182D] border border-sky-400/25 flex items-center justify-center text-sky-200 font-display font-bold ${textClass} shrink-0`}
        aria-hidden="true"
      >
        {getInitials(name)}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={name}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setStage((prev) => getNextImageLoadStage(photoUrl, prev))}
      className={`${className} ${roundedClass} object-cover object-top border border-white/15 bg-[#0A1628] shadow-md shrink-0`}
    />
  );
};

interface ActorProfileModalProps {
  person: ProfilePerson | null;
  credits: MediaContent[];
  relatedActors?: ProfilePerson[];
  loading: boolean;
  onClose: () => void;
  onSelectProject: (item: MediaContent) => void;
  onSelectPerson?: (person: ProfilePerson) => void;
}

export const ActorProfileModal: React.FC<ActorProfileModalProps> = ({
  person,
  credits,
  relatedActors = [],
  loading,
  onClose,
  onSelectProject,
  onSelectPerson,
}) => {
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (person && scrollBodyRef.current) {
      scrollBodyRef.current.scrollTop = 0;
    }
  }, [person?.name, person?.slug]);

  useEffect(() => {
    if (!person) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [person, onClose]);

  if (!person) return null;

  const displayRoles = Array.isArray(person.roles) && person.roles.length > 0 ? person.roles : [];
  const projectCount = credits.length > 0 ? credits.length : person.creditsCount || 0;
  const dramas = credits.filter((c) => c.type === 'drama');
  const movies = credits.filter((c) => c.type === 'movie');

  const modalNode = (
    <div
      className="fixed inset-0 z-[100] bg-[#040B16]/95 backdrop-blur-md flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={person.name}
      onClick={onClose}
    >
      {/* Dedicated Individual Cast Profile Panel bounded cleanly inside viewport */}
      <div
        className="w-full h-full max-w-6xl mx-auto flex flex-col bg-[#050E1C] sm:border-x sm:border-sky-400/15 shadow-2xl min-h-0"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Pinned Top Header: Actor Photo + Name + Key Info immediately visible */}
        <header className="p-4 sm:px-6 sm:py-5 border-b border-white/10 flex items-center justify-between gap-4 shrink-0 bg-gradient-to-r from-[#071426] via-[#0B1E38] to-[#071426]">
          <div className="flex items-center gap-3.5 sm:gap-5 min-w-0">
            <ActorPortrait
              name={person.name}
              photoUrl={person.photoUrl}
              className="h-20 w-20 sm:h-24 sm:w-24"
              roundedClass="rounded-2xl"
              textClass="text-xl sm:text-2xl"
            />
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-display text-xl sm:text-3xl font-bold text-white truncate">
                  {person.name}
                </h2>
                {(person.isPinnedRank1 || person.rank === 1) && (
                  <span className="px-2 py-0.5 rounded-full bg-[#19BDF2] text-[#04101F] text-[10px] font-bold shrink-0">
                    #1 Popular
                  </span>
                )}
              </div>
              {displayRoles.length > 0 && (
                <p className="text-xs sm:text-sm text-[#38BDF8] truncate">
                  {displayRoles.slice(0, 3).join(' · ')}
                </p>
              )}
              <p className="text-[11px] sm:text-xs text-[#8295AD] tabular-nums">
                {projectCount} {projectCount === 1 ? 'project' : 'projects'}
                {dramas.length > 0 && movies.length > 0
                  ? ` · ${dramas.length} drama${dramas.length === 1 ? '' : 's'}, ${movies.length} movie${movies.length === 1 ? '' : 's'}`
                  : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close actor profile"
            className="h-10 w-10 rounded-full bg-white/10 hover:bg-white/20 text-white inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        {/* Scrollable Content Starting IMMEDIATELY With All Projects */}
        <div
          ref={scrollBodyRef}
          className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6"
        >
          {/* ALL Verified Projects — Immediately visible above the fold (never capped at 3) */}
          <section className="space-y-3">
            <h3 className="font-display text-base sm:text-lg font-bold text-white flex items-center gap-2">
              <Film className="h-4 w-4 text-[#38BDF8]" />
              <span>Projects</span>
              <span className="text-xs font-normal text-[#8295AD] tabular-nums">
                ({credits.length})
              </span>
            </h3>

            {loading ? (
              <div className="py-10 flex items-center justify-center gap-2 text-sm text-[#8295AD]">
                <Loader2 className="h-5 w-5 animate-spin text-[#38BDF8]" />
                <span>Loading projects...</span>
              </div>
            ) : credits.length === 0 ? (
              <p className="py-8 text-center text-xs text-[#8295AD] rounded-2xl bg-[#071426]/60 border border-white/10">
                No public dramas or movies are linked to this profile yet.
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3.5">
                {credits.map((proj) => (
                  <button
                    key={proj.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      onSelectProject(proj);
                    }}
                    className="group rounded-xl bg-[#071426]/90 border border-white/10 hover:border-[#19BDF2]/70 overflow-hidden text-left transition-all cursor-pointer flex flex-col"
                  >
                    <StandardPoster
                      posterUrl={proj.posterUrl}
                      originalPosterUrl={proj.posterOriginalUrl}
                      title={proj.title}
                      widthHint={360}
                    />
                    <div className="p-2.5 space-y-0.5">
                      <p className="text-xs font-semibold text-white group-hover:text-[#38BDF8] truncate">
                        {proj.title}
                      </p>
                      <p className="text-[10px] text-[#8295AD] truncate">
                        {proj.type === 'movie' ? 'Movie' : 'Drama'}
                        {proj.releaseYearConfirmed && proj.releaseYear ? ` · ${proj.releaseYear}` : ''}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* People Also Search — Real Co-Stars From Shared Projects */}
          {relatedActors.length > 0 && onSelectPerson && (
            <section className="pt-5 border-t border-white/10 space-y-3">
              <h3 className="font-display text-sm sm:text-base font-bold text-white flex items-center gap-2">
                <Users className="h-4 w-4 text-[#38BDF8]" />
                <span>People Also Search</span>
              </h3>
              <div className="flex gap-3.5 overflow-x-auto no-scrollbar pb-2">
                {relatedActors.map((rel) => (
                  <button
                    key={rel.slug || rel.name}
                    type="button"
                    onClick={() => onSelectPerson(rel)}
                    className="group shrink-0 w-24 sm:w-28 flex flex-col items-center gap-2 text-center cursor-pointer"
                  >
                    <div className="rounded-full p-0.5 transition-transform duration-200 group-hover:scale-105 group-hover:ring-2 group-hover:ring-[#19BDF2]/70">
                      <ActorPortrait
                        name={rel.name}
                        photoUrl={rel.photoUrl}
                        className="h-16 w-16 sm:h-20 sm:w-20"
                        roundedClass="rounded-full"
                        textClass="text-sm sm:text-base"
                      />
                    </div>
                    <p className="text-[11px] sm:text-xs font-semibold text-white group-hover:text-[#38BDF8] truncate w-full transition-colors">
                      {rel.name}
                    </p>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Verified Biography & Attribution below Projects & People Also Search */}
          {(person.bio || person.imageAttribution || person.imageSource) && (
            <section className="pt-5 border-t border-white/10 space-y-2 pb-4">
              {person.bio && (
                <>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[#38BDF8]">
                    Biography
                  </h3>
                  <p className="text-xs sm:text-sm text-[#DCEBFA]/90 leading-relaxed max-w-3xl">
                    {person.bio}
                  </p>
                </>
              )}
              {(person.imageAttribution || person.imageSource) && (
                <p className="text-[10px] text-[#8295AD]">
                  Photo source: {person.imageAttribution || person.imageSource}
                </p>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return modalNode;
  return createPortal(modalNode, document.body);
};
