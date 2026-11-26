import { Vector } from './MapConfig.js';

export default class TerrainMap {
	/** @type {"int" | "short" | "byte"} */
	type;
	/** @type {number} */
	res;
	/** @type {number} */
	channels;
	/** @type {number} */
	worldSize;
	/** @type {Array<Uint8Array | Uint16Array | Uint32Array>} */
	data;

	/**
	 *
	 * @param {Uint8Array | Array<Uint8Array | Uint16Array | Uint32Array>} data
	 * @param {number} channels
	 * @param {"int" | "short" | "byte"} type
	 * @param {number} worldSize
	 */
	constructor(data, channels, type, worldSize) {
		//needed when creating the class in a worker from the data
		if (Array.isArray(data)) {
			this.setData(data, channels, type, Math.sqrt(data[0].length), worldSize);
			return;
		}

		this.channels = channels;
		this.worldSize = worldSize;
		let offset = data.byteOffset;
		/** @type {Uint8Array | Uint16Array | Uint32Array} */
		let dst;

		//not sure why the data isnt aligned but aligning it like this fixes it
		if (type == 'int' && offset % 4 != 0) {
			offset += 4 - (offset % 4);
		}
		if (type == 'short' && offset % 2 != 0) {
			offset++;
		}

		switch (type) {
			case 'int':
				dst = new Uint32Array(data.buffer, offset, data.byteLength / Uint32Array.BYTES_PER_ELEMENT);
				break;
			case 'short':
				dst = new Uint16Array(data.buffer, offset, data.byteLength / Uint16Array.BYTES_PER_ELEMENT);
				break;
			case 'byte':
				dst = new Uint8Array(data.buffer, offset, data.byteLength / Uint8Array.BYTES_PER_ELEMENT);
				break;
		}

		this.data = new Array();
		let sliceSize = dst.length / channels;
		this.res = Math.sqrt(dst.length / channels);

		for (let i = 0; i <= channels - 1; i++) {
			//resize reads directly out of dst at an offset - no need to slice() a copy first
			let resizedSlice = this.resize(dst, this.res, this.res, worldSize, worldSize, i * sliceSize);
			this.data.push(resizedSlice);
		}

		this.type = type;
	}

	/**
	 * Gets the data from a channel with the correct view + as sharedArrayBuffer
	 * @param {number} channel
	 * @param {boolean} [asSharedBuffer]
	 * @return {Uint8Array | Uint16Array | Uint32Array}
	 */
	getData(channel = 0, asSharedBuffer) {
		const channelData = this.getChannel(channel);
		if (channelData == undefined) throw 'Channel does not exist!';
		if (!asSharedBuffer) return channelData;

		//using the prototype constructor so we dont need to use new Unit8Array, Unit16Array ...
		const prototypeChannelData = Object.getPrototypeOf(channelData);

		const sharedBuffer = new SharedArrayBuffer(prototypeChannelData.BYTES_PER_ELEMENT * channelData.length);
		const sharedArray = new prototypeChannelData.constructor(sharedBuffer);
		sharedArray.set(channelData);
		return sharedArray;
	}

	/**
	 *
	 * @param {Array<Uint8Array | Uint16Array | Uint32Array>} data
	 * @param {number} channels
	 * @param {"int" | "short" | "byte"} type
	 * @param {number} res
	 * @param {number} worldSize
	 */
	setData(data, channels, type, res, worldSize) {
		this.type = type;
		this.res = res;
		this.channels = channels;
		this.worldSize = worldSize;
		this.data = data;
	}

	/**
	 * Bilinear resize of a w1xh1 region of `pixels` (starting at `srcOffset`) into a new
	 * w2xh2 typed array, flipping vertically to match the source data's orientation.
	 * Source row/column sample positions + fractions are precomputed once per axis instead
	 * of being recomputed for every output pixel, which is what made this a main-thread
	 * bottleneck when called once per splat channel (8 channels) at world resolution.
	 * @param {*} pixels
	 * @param {number} w1
	 * @param {number} h1
	 * @param {number} w2
	 * @param {number} h2
	 * @param {number} [srcOffset]
	 * @returns {*}
	 */
	resize(pixels, w1, h1, w2, h2, srcOffset = 0) {
		const temp = new pixels.constructor(w2 * h2);
		const x_ratio = w1 / w2;
		const y_ratio = h1 / h2;

		const x0 = new Int32Array(w2);
		const x1 = new Int32Array(w2);
		const xFrac = new Float32Array(w2);
		for (let j = 0; j < w2; j++) {
			const sx = (j + 0.5) * x_ratio - 0.5;
			const sx0 = Math.floor(sx);
			x0[j] = Math.min(Math.max(sx0, 0), w1 - 1);
			x1[j] = Math.min(sx0 + 1, w1 - 1);
			xFrac[j] = Math.min(Math.max(sx - sx0, 0), 1);
		}

		const y0 = new Int32Array(h2);
		const y1 = new Int32Array(h2);
		const yFrac = new Float32Array(h2);
		for (let i = 0; i < h2; i++) {
			const flippedRow = h2 - i - 1; // flip vertically
			const sy = (flippedRow + 0.5) * y_ratio - 0.5;
			const sy0 = Math.floor(sy);
			y0[i] = Math.min(Math.max(sy0, 0), h1 - 1);
			y1[i] = Math.min(sy0 + 1, h1 - 1);
			yFrac[i] = Math.min(Math.max(sy - sy0, 0), 1);
		}

		for (let i = 0; i < h2; i++) {
			const row0 = srcOffset + y0[i] * w1;
			const row1 = srcOffset + y1[i] * w1;
			const fy = yFrac[i];
			const outRow = i * w2;
			for (let j = 0; j < w2; j++) {
				const fx = xFrac[j];
				const cx0 = x0[j];
				const cx1 = x1[j];
				const v00 = pixels[row0 + cx0];
				const v01 = pixels[row0 + cx1];
				const v10 = pixels[row1 + cx0];
				const v11 = pixels[row1 + cx1];
				const top = v00 + (v01 - v00) * fx;
				const bottom = v10 + (v11 - v10) * fx;
				temp[outRow + j] = Math.round(top + (bottom - top) * fy);
			}
		}
		return temp;
	}

	getDst() {
		let resizedData = this.data.map((x) => this.resize(x, this.worldSize, this.worldSize, this.res, this.res));
		let size = resizedData[0].byteLength; //all of them should be the same length

		let finalArray = new resizedData[0].constructor(new ArrayBuffer(size * resizedData.length));
		resizedData.forEach((data, i) => {
			finalArray.set(data, i * size);
		});

		let returnArray = new Uint8Array(finalArray.buffer, finalArray.byteOffset, finalArray.byteLength);
		return returnArray;
	}

	get(x = 0, y = 0, channel = 0) {
		return this.data[channel][x * this.worldSize + y];
	}

	/**
	 * @param {number} value
	 * @param {number} x
	 * @param {number} y
	 * @param {number} channel
	 */
	set(value, x = 0, y = 0, channel = 0) {
		this.data[channel][x * this.worldSize + y] = value;
	}

	/**
	 * @param {number} x
	 * @param {number} y
	 * @returns {Vector}
	 */
	getNormal(x = 0, y = 0, channel = 0) {
		const vec1 = new Vector(1, 0, this.get(x, y, channel) - this.get(x + 1, y, channel));
		const vec2 = new Vector(0, 1, this.get(x, y, channel) - this.get(x, y + 1, channel));
		const normal = Vector.Normalize(Vector.Cross(vec1, vec2));
		return normal;
	}

	getNormalized(x = 0, y = 0, channel = 0) {
		let maxValue = 2 ** (this.BytesPerElement() * 8) - 1;
		return this.get(x, y, channel) / maxValue;
	}

	/**
	 * @param {number} value
	 * @param {number} x
	 * @param {number} y
	 * @param {number} channel
	 */
	setNormalized(value, x = 0, y = 0, channel = 0) {
		let maxValue = 2 ** (this.BytesPerElement() * 8) - 1;
		this.set(Math.min(1, value) * maxValue, x, y, channel);
	}

	/**
	 * @param {number} channel
	 * @returns
	 */
	getChannel(channel) {
		return this.data[channel];
	}

	channelsAmount() {
		return this.channels;
	}

	BytesPerElement() {
		switch (this.type) {
			case 'int':
				return 4;
			case 'short':
				return 2;
			case 'byte':
				return 1;
		}
	}
}
