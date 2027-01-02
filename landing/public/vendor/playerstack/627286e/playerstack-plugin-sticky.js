(()=>{var E=["bottom-right","bottom-left","top-right","top-left"],h=new WeakMap,u="playerstack-sticky",a=`:where(player-stack).${u}`,m="--playerstack-sticky-offset",p=`var(${m}, 16px)`,O="(max-width: 599.98px)",I=".playerstack-cta, .playerstack-email-gate, .playerstack-intro-card";function R(e){let[t,s]=e.split("-");return`${a}[data-playerstack-sticky-position="${e}"] {
  top: auto;
  right: auto;
  bottom: auto;
  left: auto;
  ${t}: ${p};
  ${s}: ${p};
}`}function A(){if(typeof document>"u"||document.getElementById("playerstack-sticky-styles"))return;let e=document.createElement("style");e.id="playerstack-sticky-styles",e.textContent=`
${a} {
  position: fixed !important;
  bottom: ${p};
  right: ${p};
  width: min(360px, 40vw);
  aspect-ratio: 16 / 9;
  z-index: 9999;
  max-width: calc(100% - 2 * ${p}) !important;
  min-width: 0 !important;
  margin: 0 !important;
  background: #000;
  box-shadow: 0 12px 36px rgba(0,0,0,0.5);
  border-radius: 8px;
  overflow: hidden;
}
${a} media-controller {
  position: absolute !important;
  inset: 0;
  width: 100% !important;
  height: 100% !important;
}
:where(player-stack) > .playerstack-sticky-close {
  position: absolute;
  top: 0;
  right: 0;
  z-index: 10001;
  width: 44px;
  height: 44px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(0,0,0,0.8) 0 14px, transparent 14.5px);
  color: #fff;
  font: 18px/1 sans-serif;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
}
${a} > .playerstack-action-bar {
  margin-top: 40px;
}
${a} > .playerstack-intro-card > .playerstack-intro-card-close {
  right: 52px !important;
}
${E.slice(1).map(R).join(`
`)}
@media ${O} {
  ${a}.${u} {
    top: auto;
    left: calc(8px + env(safe-area-inset-left, 0px));
    right: calc(8px + env(safe-area-inset-right, 0px));
    bottom: calc(var(${m}, 8px) + env(safe-area-inset-bottom, 0px));
    width: auto !important;
    max-width: none !important;
    height: auto !important;
    max-height: none !important;
    min-height: 0 !important;
  }
}
${a}.${u}:has(> :is(${I})) {
  aspect-ratio: auto;
  height: min(60vh, 420px) !important;
  height: min(60dvh, 420px) !important;
}
`,document.head.appendChild(e)}function F(e){let t=["inert","aria-hidden"];new MutationObserver(()=>{for(let s of t)e.removeAttribute(s)}).observe(e,{attributeFilter:t})}var S={name:"sticky",async init(e){let t=e.config.sticky;if(!t?.enabled)return;A();let s=!1,l=!1,r=null,n=null,f=t.threshold??.15,k=Math.min(Math.max(f*4,.5),1),b=E.find(o=>o===t.position),y=typeof t.offset=="number"&&Number.isFinite(t.offset)&&t.offset>=0?t.offset:void 0,L=()=>{n||(n=document.createElement("button"),n.type="button",n.className="playerstack-sticky-close",n.textContent="\xD7",n.setAttribute("aria-label","Dismiss sticky player"),n.addEventListener("click",()=>{s=!0,d(),i.disconnect()}),F(n),e.container.appendChild(n))},M=()=>{l=!0,i.unobserve(e.container);let o=e.container.offsetWidth,c=e.container.offsetHeight;r=document.createElement("div"),r.setAttribute("aria-hidden","true"),r.style.cssText=`width:${o}px;height:${c}px;visibility:hidden;pointer-events:none;flex-shrink:0;`,e.container.parentElement?.insertBefore(r,e.container),b&&(e.container.dataset.playerstackStickyPosition=b),y!==void 0&&e.container.style.setProperty(m,`${y}px`),e.container.classList.add(u),i.observe(r),L()},d=()=>{l=!1,e.container.classList.remove(u),delete e.container.dataset.playerstackStickyPosition,y!==void 0&&e.container.style.removeProperty(m),n?.remove(),n=null,r&&(i.unobserve(r),r.remove(),r=null),s||i.observe(e.container)},v=()=>{let o=e.container.getRootNode(),c=o.fullscreenElement??o.webkitFullscreenElement;return!!c&&e.container.contains(c)},i=new IntersectionObserver(o=>{if(!s)for(let c of o){let x=c.intersectionRatio,C=e.mediaPlayer;!l&&x<f&&C.paused!==!0&&!v()?M():l&&x>k&&d()}},{threshold:[0,f,k,1]});i.observe(e.container);let P=()=>{v()?l&&d():!s&&!l&&(i.unobserve(e.container),i.observe(e.container))},$=["fullscreenchange","webkitfullscreenchange"],w=e.container.ownerDocument;for(let o of $)w.addEventListener(o,P);h.set(e,{observer:i,closeBtn:n,cleanup:()=>{for(let o of $)w.removeEventListener(o,P);d(),i.disconnect()}})},destroy(e){h.get(e)?.cleanup(),h.delete(e)}};var g=Symbol.for("playerstack.plugin-modules");function H(){let e=globalThis;return e[g]??(e[g]=new Map)}function T(e){let t=document.currentScript;if(!(t instanceof HTMLScriptElement))throw new Error("plugin script URL is missing");H().set(t.src,e)}T(S);})();
//# sourceMappingURL=playerstack-plugin-sticky.js.map

// License notices: playerstack-plugin-sticky.js.LEGAL.txt
