// Stitches each operation takes off the left needle and leaves on the right.
export interface Effect { uses: number; leaves: number }

export const OPS: Record<string, Effect> = {
    kfb: { uses: 1, leaves: 2 }, pfb: { uses: 1, leaves: 2 },
    m1: { uses: 0, leaves: 1 }, m1l: { uses: 0, leaves: 1 }, m1r: { uses: 0, leaves: 1 },
    m1p: { uses: 0, leaves: 1 }, m1lp: { uses: 0, leaves: 1 }, m1rp: { uses: 0, leaves: 1 },
    yo: { uses: 0, leaves: 1 }, "yarn over": { uses: 0, leaves: 1 },
    k2tog: { uses: 2, leaves: 1 }, p2tog: { uses: 2, leaves: 1 },
    ssk: { uses: 2, leaves: 1 }, ssp: { uses: 2, leaves: 1 },
    k3tog: { uses: 3, leaves: 1 }, p3tog: { uses: 3, leaves: 1 }, sssk: { uses: 3, leaves: 1 },
    sk2p: { uses: 3, leaves: 1 }, s2kp: { uses: 3, leaves: 1 }, cdd: { uses: 3, leaves: 1 },
};
