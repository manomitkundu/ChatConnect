import React, { useEffect } from "react";
import BrandLogo from "../components/common/BrandLogo";

const STATUS_LINES = [
  "Loading your conversations",
  "Making room for a hello",
  "Bringing people closer",
  "Good conversations start here",
];

function LoadingPage() {
  useEffect(() => {
    const timer = setTimeout(() => {
      window.location.hash = "#/register";
    }, 5600);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="loading-page">
      <style>{`
        .loading-page{min-height:100vh;min-height:100svh;display:grid;grid-template-rows:1fr auto;background:radial-gradient(circle at 50% 32%, #DAD8FA 0%, #F5F6FC 62%);color: #1A1C35;font-family:Inter,Arial,sans-serif;overflow:hidden}
        .loading-blobs{position:fixed;inset:0;pointer-events:none;overflow:hidden}
        .loading-blobs i{position:absolute;border-radius:50%;filter:blur(70px);opacity:.55;animation:blob-drift 18s ease-in-out infinite alternate}
        .loading-blobs i:first-child{width:340px;height:340px;left:-110px;top:-90px;background:#DAD8FA}
        .loading-blobs i:nth-child(2){width:300px;height:300px;right:-100px;bottom:-70px;background:#E7E6FC;animation-delay:-9s}
        .loading-blobs i:nth-child(3){width:220px;height:220px;left:58%;top:-70px;background:#C3C1F7;opacity:.4;animation-delay:-4s}
        .loading-main{display:grid;place-items:center;padding:48px 24px;position:relative}
        .loading-page .brand{display:flex;flex-direction:column;align-items:center;text-align:center;transform:translateY(20px)}
        .loading-page .brand-logo-loading{width:172px;height:172px;display:grid;place-items:center;align-items:center;margin:0 auto;animation:arriveRear .8s cubic-bezier(0.2,0.7,0.3,1) both;position:relative}
        .loading-page .brand-logo-loading::before{content:'';position:absolute;inset:0;margin:auto;width:190px;height:190px;border-radius:50%;background:radial-gradient(circle, rgba(91,91,214,.18) 0%, rgba(91,91,214,0) 70%);animation:halo-pulse 2.6s ease-in-out infinite}
        .loading-page .brand-logo-loading::after{content:'';position:absolute;inset:0;margin:auto;width:172px;height:172px;border-radius:50%;background:conic-gradient(from 0deg, #505BC7, #355E9E, #1A5F6F, transparent 65%);-webkit-mask:radial-gradient(circle, transparent 62%, #000 63%);mask:radial-gradient(circle, transparent 62%, #000 63%);opacity:.5;animation:ring-spin 6s linear infinite}
        .loading-page .brand-logo-loading .brand-logo-image{animation:arriveFront .8s cubic-bezier(0.2,0.7,0.3,1) both}
        .loading-page h1{font-size:clamp(32px,5vw,46px);font-weight:650;letter-spacing:-2px;margin:0;line-height:1.2;animation:fadeUp .7s .1s ease both}
        .loading-page h1::after{content:'';display:block;width:64px;height:4px;margin:10px auto 0;border-radius:999px;background:linear-gradient(90deg,#505BC7,#355E9E,#1A5F6F)}
        .loading-page .status{display:grid;place-items:center;min-height:28px;font-size:14px;color:#6B7294;margin:22px 0 0;letter-spacing:.02em;animation:fadeUp .7s .2s ease both}
        .loading-page .status-line{grid-area:1/1;opacity:0;transform:translateY(9px);animation:rotateLine 8s ease-in-out infinite;white-space:nowrap}
        .loading-page .status-line:nth-child(2){animation-delay:2s}
        .loading-page .status-line:nth-child(3){animation-delay:4s}
        .loading-page .status-line:nth-child(4){animation-delay:6s}
        .loading-page .ellipsis{display:inline-flex;gap:3px;margin-left:4px}
        .loading-page .ellipsis i{width:3px;height:3px;background:#505BC7;border-radius:50%;animation:textDot 1.2s ease-in-out infinite}
        .loading-page .ellipsis i:nth-child(2){animation-delay:.15s}
        .loading-page .ellipsis i:nth-child(3){animation-delay:.3s}
        .loading-footer{text-align:center;font-size:14px;color:#6B7294;padding:24px 24px 38px;letter-spacing:.02em;animation:fadeUp .7s .3s ease both}
        .loading-progress{width:160px;height:4px;margin:16px auto 0;border-radius:999px;background:rgba(53,94,158,.14);overflow:hidden}
        .loading-progress i{display:block;width:40%;height:100%;border-radius:999px;background:linear-gradient(90deg,#505BC7,#355E9E,#1A5F6F);animation:progress-sweep 1.6s ease-in-out infinite}
        @keyframes progress-sweep{0%{transform:translateX(-110%)}100%{transform:translateX(280%)}}
        @keyframes ring-spin{to{transform:rotate(360deg)}}
        @keyframes rotateLine{0%{opacity:0;transform:translateY(9px)}4%,20%{opacity:1;transform:translateY(0)}25%,100%{opacity:0;transform:translateY(-9px)}}
        @keyframes textDot{0%,60%,100%{opacity:.3;transform:translateY(0)}30%{opacity:1;transform:translateY(-3px)}}
        @keyframes arriveFront{from{opacity:0;transform:translateY(20px) scale(.96)}to{opacity:1;transform:translateY(0) scale(1)}}
        @keyframes arriveRear{from{opacity:0;transform:translateY(20px) scale(.96)}to{opacity:1;transform:translateY(0) scale(1)}}
        @keyframes fadeUp{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:translateY(0)}}
        @keyframes halo-pulse{0%,100%{transform:scale(1);opacity:.8}50%{transform:scale(1.08);opacity:1}}
        @keyframes blob-drift{from{transform:translate(0,0)}to{transform:translate(40px,30px)}}
        @media(prefers-reduced-motion:reduce){.loading-page .brand-logo-loading,.loading-page .brand-logo-loading::before,.loading-page .brand-logo-loading::after,.loading-page .brand-logo-loading .brand-logo-image-wrapper,.loading-page .brand-logo-loading .brand-logo-image,.loading-page h1,.loading-page .status,.loading-page .status-line,.loading-page .ellipsis i,.loading-page .loading-footer,.loading-progress i,.loading-blobs i{animation:none}.loading-page .status-line{display:none}.loading-page .status-line:first-child{display:block;opacity:1;transform:none}.loading-blobs{display:none}}
        @media(max-width:480px){.loading-page .brand{transform:none}.loading-footer{padding-bottom:28px}}
      `}</style>
      <div className="loading-blobs" aria-hidden="true">
        <i></i>
        <i></i>
        <i></i>
      </div>
      <main className="loading-main">
        <div className="brand" role="status" aria-label="ChatConnect is loading">
          <BrandLogo loadingStyle={true} showName={false} />
          <h1>ChatConnect</h1>
          <div className="status" aria-hidden="true">
            {STATUS_LINES.map((line) => (
              <span key={line} className="status-line">
                {line}
                <span className="ellipsis">
                  <i></i>
                  <i></i>
                  <i></i>
                </span>
              </span>
            ))}
          </div>
          <div className="loading-progress" aria-hidden="true"><i></i></div>
        </div>
      </main>
      <footer className="loading-footer">Connect. Chat. Stay Close.</footer>
    </div>
  );
}

export default LoadingPage;
