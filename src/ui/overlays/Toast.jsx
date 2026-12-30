export function Toast({ msg }) {
  const failed = /^(Failed|Could not|Export failed|Import failed|Share failed)/i.test(msg || '');
  return <div className="toast" role={failed ? 'alert' : 'status'} aria-live={failed ? 'assertive' : 'polite'} aria-atomic="true">{msg}</div>;
}
