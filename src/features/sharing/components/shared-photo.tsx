"use client";

import { useState } from "react";

export function SharedPhoto({ token }: { token: string }) {
  const [unavailable, setUnavailable] = useState(false);
  if (unavailable) return <p role="status">만료되었거나 사용할 수 없는 공유 링크입니다.</p>;

  return (
    // The API checks this link on every fetch, so the Next.js image cache is not used.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/api/share/${token}`}
      ref={image => {
        // The server-rendered request may have failed before hydration attached onError.
        if (image?.complete && image.naturalWidth === 0) setUnavailable(true);
      }}
      alt="공유된 사진"
      width={300}
      height={400}
      referrerPolicy="no-referrer"
      onError={() => setUnavailable(true)}
      className="rounded-lg"
      style={{ width: "100%", maxWidth: 480, height: "auto" }}
    />
  );
}
