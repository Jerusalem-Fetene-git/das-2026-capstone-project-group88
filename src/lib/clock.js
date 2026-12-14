export function createClock(initial = () => new Date()) {
    if (typeof initial === 'function') {
        return { now: () => new Date(initial()) };
    }
    let currentMs = initial instanceof Date ? initial.getTime() : Date.parse(initial);
    return {
        now: () => new Date(currentMs),
        advance(ms) {
            currentMs += ms;
            return new Date(currentMs);
        },
        set(value) {
            currentMs = value instanceof Date ? value.getTime() : Date.parse(value);
            return new Date(currentMs);
        },
    };
}

export const systemClock = createClock();