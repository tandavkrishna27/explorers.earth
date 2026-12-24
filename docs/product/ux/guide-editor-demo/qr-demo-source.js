import { create } from 'qrcode';

window.guideQr = {
  svg(url) {
    const modules = create(url, { errorCorrectionLevel: 'M' }).modules;
    const size = modules.size;
    const path = [];
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        if (modules.get(row, col)) path.push('M'+(col+4)+' '+(row+4)+'h1v1h-1z');
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Guide link QR code" viewBox="0 0 '+(size+8)+' '+(size+8)+'" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="white"/><path d="'+path.join('')+'" fill="#0f172a"/></svg>';
  }
};
