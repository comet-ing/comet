const rollupBaseUrl = () =>
    (process.env.ROLLUP_HTTP_SERVER_URL || "http://127.0.0.1:5004").replace(
        /\/$/,
        "",
    );

async function postJson(path, body) {
    const response = await fetch(`${rollupBaseUrl()}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
    if (!response.ok) {
        throw new Error(`${path} failed: ${response.status} ${response.statusText}`);
    }
    return response;
}

export function createRollupOutputs() {
    return {
        async createReport(report) {
            await postJson("/report", report);
        },
        async createVoucher(voucher) {
            await postJson("/voucher", voucher);
        },
        async createNotice(notice) {
            const response = await postJson("/notice", notice);
            return response.json();
        },
    };
}

/**
 * Poll /finish and dispatch advance / inspect handlers (Rollups v2 backend loop).
 */
export async function runFinishLoop({ handleAdvance, handleInspect }) {
    let status = "accept";

    while (true) {
        const response = await fetch(`${rollupBaseUrl()}/finish`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status }),
        });

        if (response.status === 200) {
            const data = await response.text();
            if (!data) {
                continue;
            }

            const request = JSON.parse(data);
            switch (request.request_type) {
                case "advance_state":
                    status = await handleAdvance(request.data);
                    break;
                case "inspect_state":
                    await handleInspect(request.data);
                    break;
                default:
                    break;
            }
        }
    }
}
