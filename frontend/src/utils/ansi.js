// 1.5.153: container logs (docker compose logs) and other tool output carry terminal control
// sequences such as ESC[2K (clear line) or colours (ESC[32m). A log field shows plain text, so these
// are removed before showing or copying. Covers CSI and OSC sequences, single ESC codes and the
// other C0 control characters except tab and newline.
const CSI = /\u001b\[[0-?]*[ -/]*[@-~]/g;
const OSC = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
const SINGLE = /\u001b[@-Z\\-_]/g;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

export function stripAnsi(value) {
  if (typeof value !== 'string' || !value) return value;
  return value.replace(OSC, '').replace(CSI, '').replace(SINGLE, '').replace(/\r\n/g, '\n').replace(/\r/g, '').replace(CONTROL, '');
}

export default stripAnsi;
