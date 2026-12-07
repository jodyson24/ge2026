import { useEffect, useRef } from 'react';
import { EVENT } from '@ge2026/shared';
import { photoUrl } from '../lib/photos';

const SEEN_KEY = 'ge2026-gifting-seen';

export function GiftingDetails({ compact = false }: { compact?: boolean }) {
  return (
    <div className={compact ? 'gifting-details gifting-details--compact' : 'gifting-details'}>
      <p className="section__kicker">A note on gifts</p>
      <h2>For those who wish to give</h2>
      <p>{EVENT.gifting.message}</p>
      <dl className="gifting-details__account">
        <div><dt>Account name</dt><dd>{EVENT.gifting.accountName}</dd></div>
        <div><dt>Account number</dt><dd>{EVENT.gifting.accountNumber}</dd></div>
        <div><dt>Bank</dt><dd>{EVENT.gifting.bank}</dd></div>
      </dl>
    </div>
  );
}

export function GiftingWelcome() {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    try {
      if (sessionStorage.getItem(SEEN_KEY) === '1') return;
    } catch { /* Private browsing can disable storage. */ }
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  function rememberDismissal() {
    try { sessionStorage.setItem(SEEN_KEY, '1'); } catch { /* Keep dismissal functional. */ }
  }

  function close() {
    rememberDismissal();
    dialog.current?.close();
  }

  return (
    <dialog className="gifting-dialog" ref={dialog} onClose={rememberDismissal} aria-labelledby="gifting-title">
      <div className="gifting-dialog__grid">
        <img
          src={photoUrl(EVENT.photos.hero, 480)}
          alt="Gift and Emmanuel together"
          width="480"
          height="600"
        />
        <div className="gifting-dialog__body">
          <button type="button" className="gifting-dialog__close" onClick={close} aria-label="Close gifting message">×</button>
          <div id="gifting-title"><GiftingDetails /></div>
          <button type="button" className="btn btn--primary" onClick={close}>Continue to the website</button>
        </div>
      </div>
    </dialog>
  );
}
