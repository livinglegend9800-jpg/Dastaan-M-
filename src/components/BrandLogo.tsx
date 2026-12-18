import React from 'react';

export const OFFICIAL_LOGO_URL =
  '/assets/aistudio/file_000000003230820b97ef748f246cda6c_6c3e0a5a.png';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  showWordmark?: boolean;
  className?: string;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  size = 'md',
  showWordmark = true,
  className = '',
}) => {
  const imgSize =
    size === 'sm'
      ? 'h-8 w-8 rounded-lg'
      : size === 'md'
        ? 'h-9 w-9 rounded-xl'
        : size === 'lg'
          ? 'h-14 w-14 rounded-2xl'
          : 'h-24 w-24 rounded-3xl';

  const textSize =
    size === 'sm'
      ? 'text-base'
      : size === 'md'
        ? 'text-lg'
        : size === 'lg'
          ? 'text-2xl'
          : 'text-3xl';

  return (
    <div className={`inline-flex items-center gap-2.5 shrink-0 ${className}`}>
      <div
        className={`${imgSize} relative overflow-hidden bg-[#071426] border border-[#19BDF2]/55 shadow-[0_0_20px_rgba(25,189,242,0.28),inset_0_1px_0_rgba(220,235,250,0.34)] flex items-center justify-center shrink-0`}
      >
        <img
          src={OFFICIAL_LOGO_URL}
          alt="Dastaan M+"
          loading="eager"
          decoding="sync"
          fetchPriority="high"
          className="h-full w-full object-contain scale-105"
        />
      </div>
      {showWordmark && (
        <span
          className={`font-display font-bold tracking-tight whitespace-nowrap ${textSize}`}
        >
          <span className="bg-gradient-to-b from-[#DCEBFA] via-[#DCEBFA] to-[#8295AD] bg-clip-text text-transparent">
            Dastaan
          </span>{' '}
          <span className="bg-gradient-to-r from-[#19BDF2] to-[#3978FF] bg-clip-text text-transparent drop-shadow-[0_0_12px_rgba(25,189,242,0.5)]">
            M+
          </span>
        </span>
      )}
    </div>
  );
};
