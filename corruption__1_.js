class FlashCorruptor {
  constructor() {
    this.originalBuffer = null;
    this.corruptedBuffer = null;
  }

  async loadFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        this.originalBuffer = reader.result;
        resolve(reader.result);
      };
      reader.onerror = reject;
      reader.readAsArrayBuffer(file);
    });
  }

  corrupt(amount, type) {
    if (!this.originalBuffer) {
      throw new Error('No file loaded');
    }

    const view = new Uint8Array(this.originalBuffer);
    const corrupted = new Uint8Array(view);
    const corruptionAmount = Math.floor((amount / 100) * view.length);

    switch (type) {
      case 'random':
        this.randomCorruption(corrupted, corruptionAmount);
        break;
      case 'shift':
        this.shiftCorruption(corrupted, corruptionAmount);
        break;
      case 'reverse':
        this.reverseChunksCorruption(corrupted, corruptionAmount);
        break;
    }

    this.corruptedBuffer = corrupted.buffer;
    return this.corruptedBuffer;
  }

  randomCorruption(data, amount) {
    for (let i = 0; i < amount; i++) {
      const pos = Math.floor(Math.random() * data.length);
      data[pos] = Math.floor(Math.random() * 256);
    }
  }

  shiftCorruption(data, amount) {
    const shift = Math.floor(Math.random() * 8);
    for (let i = 0; i < amount; i++) {
      const pos = Math.floor(Math.random() * data.length);
      data[pos] = data[pos] << shift | data[pos] >> (8 - shift);
    }
  }

  reverseChunksCorruption(data, amount) {
    const chunkSize = Math.floor(Math.random() * 16) + 4;
    for (let i = 0; i < amount; i += chunkSize) {
      const start = Math.floor(Math.random() * (data.length - chunkSize));
      const chunk = data.slice(start, start + chunkSize);
      for (let j = 0; j < chunk.length / 2; j++) {
        const temp = chunk[j];
        chunk[j] = chunk[chunk.length - 1 - j];
        chunk[chunk.length - 1 - j] = temp;
      }
    }
  }

  getCorruptedBlob(originalFileName) {
    if (!this.corruptedBuffer) {
      throw new Error('No corrupted data available');
    }
    const extension = originalFileName.split('.').pop().toLowerCase();
    const mimeType = extension === 'swf' ? 'application/x-shockwave-flash' : 'application/octet-stream';
    return new Blob([this.corruptedBuffer], { type: mimeType });
  }
}