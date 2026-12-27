import React from "react";

export const ConnectingBar: React.FC = () => (
  <div className="pointer-events-none absolute top-0 left-0 right-0 z-30 h-[2px] overflow-hidden bg-ct-accent-soft">
    <div className="h-full w-1/3 bg-gradient-to-r from-transparent via-ct-accent to-transparent animate-shimmer" />
  </div>
);
