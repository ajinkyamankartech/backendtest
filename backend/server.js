const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");

const WebSocket = require("ws");
const { WebSocketServer } = WebSocket;


// =======================================================
// SETTINGS
// =======================================================

const PORT = process.env.PORT || 10000;
const HOST = "0.0.0.0";

const INDEX_FILE = path.join(
    __dirname,
    "public",
    "index.html"
);


// =======================================================
// GLOBAL COUNTDOWN STATE
// =======================================================

/*
 * Node.js is the authority for the timer.
 *
 * Unity and Admin only display the timer based
 * on the server state.
 *
 * No persistence:
 * if Node restarts, state returns to idle.
 */
let countdown = {

    state: "idle",

    startTimeMs: 0,

    endTimeMs: 0,

    durationSeconds: 0

};


// =======================================================
// HTTP SERVER
// =======================================================

const server = http.createServer(
    (req, res) =>
    {
        fs.readFile(
            INDEX_FILE,
            (error, data) =>
            {
                if (error)
                {
                    res.writeHead(
                        500,
                        {
                            "Content-Type":
                                "text/plain"
                        }
                    );

                    res.end(
                        "Unable to load index.html"
                    );

                    return;
                }


                res.writeHead(
                    200,
                    {
                        "Content-Type":
                            "text/html; charset=utf-8"
                    }
                );


                res.end(data);
            }
        );
    }
);


// =======================================================
// WEBSOCKET SERVER
// =======================================================

const wss = new WebSocketServer({
    server: server
});


// =======================================================
// LOG
// =======================================================

function log(message)
{
    const time =
        new Date().toLocaleTimeString();


    console.log(
        `[${time}] ${message}`
    );
}


// =======================================================
// GET LOCAL IP ADDRESSES
// =======================================================

function getLocalIPs()
{
    const interfaces =
        os.networkInterfaces();


    const addresses = [];


    for (
        const interfaceName
        of Object.keys(interfaces)
    )
    {
        const networks =
            interfaces[interfaceName] || [];


        for (const network of networks)
        {
            if (
                network.family === "IPv4" &&
                !network.internal
            )
            {
                addresses.push(
                    network.address
                );
            }
        }
    }


    return addresses;
}


// =======================================================
// SEND JSON TO ONE CLIENT
// =======================================================

function sendJson(
    socket,
    message
)
{
    if (
        !socket ||
        socket.readyState !==
            WebSocket.OPEN
    )
    {
        return;
    }


    socket.send(
        JSON.stringify(
            message
        )
    );
}


// =======================================================
// BROADCAST TO ALL CLIENTS
// =======================================================

function broadcastToAll(
    message
)
{
    const json =
        JSON.stringify(
            message
        );


    for (
        const client
        of wss.clients
    )
    {
        if (
            client.readyState ===
                WebSocket.OPEN
        )
        {
            client.send(
                json
            );
        }
    }
}


// =======================================================
// BROADCAST TO UNITY ONLY
// =======================================================

function broadcastToUnity(
    message
)
{
    const json =
        JSON.stringify(
            message
        );


    let receiverCount = 0;


    for (
        const client
        of wss.clients
    )
    {
        if (
            client.readyState ===
                WebSocket.OPEN &&
            client.clientType ===
                "unity"
        )
        {
            client.send(
                json
            );


            receiverCount++;
        }
    }


    return receiverCount;
}


// =======================================================
// CEREMONY EVENT
// =======================================================

function broadcastCeremonyEvent(
    eventName
)
{
    const message = {

        type: "event",

        eventName: eventName

    };


    const receiverCount =
        broadcastToUnity(
            message
        );


    log(
        `EVENT "${eventName}" → ` +
        `${receiverCount} Unity client(s)`
    );
}


// =======================================================
// GET COUNTDOWN STATE
// =======================================================

function getCountdownState()
{
    const now =
        Date.now();


    let remainingSeconds = 0;


    if (
        countdown.state ===
        "running"
    )
    {
        remainingSeconds =
            Math.max(
                0,
                (
                    countdown.endTimeMs -
                    now
                )
                / 1000
            );
    }


    return {

        type:
            "countdown_state",

        state:
            countdown.state,

        serverTimeMs:
            now,

        startTimeMs:
            countdown.startTimeMs,

        endTimeMs:
            countdown.endTimeMs,

        durationSeconds:
            countdown.durationSeconds,

        remainingSeconds:
            remainingSeconds

    };
}


// =======================================================
// SEND COUNTDOWN STATE TO SINGLE CLIENT
// =======================================================

function sendCountdownState(
    socket
)
{
    sendJson(
        socket,
        getCountdownState()
    );
}


// =======================================================
// BROADCAST COUNTDOWN STATE
// =======================================================

function broadcastCountdownState()
{
    const state =
        getCountdownState();


    broadcastToAll(
        state
    );
}


// =======================================================
// START COUNTDOWN
// =======================================================

function startCountdown(
    durationSeconds
)
{
    const duration =
        Number(
            durationSeconds
        );


    if (
        !Number.isFinite(
            duration
        ) ||
        duration <= 0
    )
    {
        log(
            "Invalid countdown duration."
        );


        return false;
    }


    const now =
        Date.now();


    countdown.state =
        "running";


    countdown.startTimeMs =
        now;


    countdown.durationSeconds =
        duration;


    countdown.endTimeMs =
        now +
        duration * 1000;


    log(
        "========================================"
    );


    log(
        `COUNTDOWN STARTED → ${duration}s`
    );


    log(
        `Start: ` +
        `${new Date(
            countdown.startTimeMs
        ).toLocaleTimeString()}`
    );


    log(
        `End: ` +
        `${new Date(
            countdown.endTimeMs
        ).toLocaleTimeString()}`
    );


    log(
        "========================================"
    );


    /*
     * Immediately synchronize every client.
     */
    broadcastCountdownState();


    return true;
}


// =======================================================
// COMPLETE COUNTDOWN
// =======================================================

function completeCountdown()
{
    /*
     * Prevent duplicate completion.
     */
    if (
        countdown.state !==
        "running"
    )
    {
        return;
    }


    countdown.state =
        "completed";


    log(
        "========================================"
    );


    log(
        "COUNTDOWN COMPLETED"
    );


    log(
        "========================================"
    );


    /*
     * Send authoritative final countdown state.
     */
    broadcastCountdownState();


    /*
     * Additional completion event.
     *
     * Unity uses this as an immediate safeguard
     * to load TestB.
     */
    broadcastToAll(
        {
            type:
                "countdown_completed"
        }
    );
}


// =======================================================
// RESET COUNTDOWN
// =======================================================

function resetCountdown()
{
    countdown = {

        state:
            "idle",

        startTimeMs:
            0,

        endTimeMs:
            0,

        durationSeconds:
            0

    };


    log(
        "========================================"
    );


    log(
        "COUNTDOWN RESET"
    );


    log(
        "========================================"
    );


    /*
     * Sends idle state to Unity.
     *
     * Unity can return to TestA.
     */
    broadcastCountdownState();
}


// =======================================================
// WEBSOCKET CONNECTION
// =======================================================

wss.on(
    "connection",
    (
        socket,
        request
    ) =>
    {
        // -----------------------------------------------
        // Default client information
        // -----------------------------------------------

        socket.clientType =
            "unknown";


        socket.clientName =
            "Unknown";


        socket.deviceId =
            "Unknown";


        socket.isAlive =
            true;


        const remoteAddress =
            request.socket.remoteAddress;


        log(
            `NEW CONNECTION → ${remoteAddress}`
        );


        // ===================================================
        // HEARTBEAT RESPONSE
        // ===================================================

        socket.on(
            "pong",
            () =>
            {
                socket.isAlive =
                    true;
            }
        );


        // ===================================================
        // RECEIVE MESSAGE
        // ===================================================

        socket.on(
            "message",
            data =>
            {
                let message;


                try
                {
                    message =
                        JSON.parse(
                            data.toString()
                        );
                }
                catch (error)
                {
                    log(
                        `INVALID JSON → ${remoteAddress}`
                    );


                    return;
                }


                // ===========================================
                // REGISTER CLIENT
                // ===========================================

                if (
                    message.type ===
                    "register"
                )
                {
                    socket.clientType =
                        message.client ||
                        "unknown";


                    socket.clientName =
                        message.deviceName ||
                        message.name ||
                        "Unknown";


                    socket.deviceId =
                        message.deviceId ||
                        "Unknown";


                    log(
                        `REGISTERED → ` +
                        `${socket.clientType} | ` +
                        `${socket.deviceId} | ` +
                        `${socket.clientName}`
                    );


                    /*
                     * Very important:
                     *
                     * Whenever a Unity WebGL build reconnects,
                     * immediately send current countdown state.
                     *
                     * This allows timer resume.
                     */
                    sendCountdownState(
                        socket
                    );


                    return;
                }


                // ===========================================
                // CEREMONY EVENT
                // ===========================================

                if (
                    message.type ===
                        "event" &&
                    typeof message.eventName ===
                        "string"
                )
                {
                    log(
                        `ADMIN EVENT → ` +
                        `${message.eventName}`
                    );


                    broadcastCeremonyEvent(
                        message.eventName
                    );


                    return;
                }


                // ===========================================
                // START COUNTDOWN
                // ===========================================

                if (
                    message.type ===
                    "countdown_start"
                )
                {
                    log(
                        `COUNTDOWN START REQUEST → ` +
                        `${message.durationSeconds}s`
                    );


                    const success =
                        startCountdown(
                            message.durationSeconds
                        );


                    if (!success)
                    {
                        sendJson(
                            socket,
                            {
                                type:
                                    "server_error",

                                message:
                                    "Invalid countdown duration."
                            }
                        );
                    }


                    return;
                }


                // ===========================================
                // RESET COUNTDOWN
                // ===========================================

                if (
                    message.type ===
                    "countdown_reset"
                )
                {
                    log(
                        "COUNTDOWN RESET REQUEST"
                    );


                    resetCountdown();


                    return;
                }


                // ===========================================
                // UNITY STATUS
                // ===========================================

                if (
                    message.type ===
                    "status"
                )
                {
                    log(
                        `UNITY STATUS → ` +
                        `${message.deviceId} | ` +
                        `${message.status}`
                    );


                    return;
                }


                // ===========================================
                // REQUEST CURRENT TIMER
                // ===========================================

                if (
                    message.type ===
                    "get_countdown_state"
                )
                {
                    sendCountdownState(
                        socket
                    );


                    return;
                }


                // ===========================================
                // UNKNOWN
                // ===========================================

                log(
                    `UNKNOWN MESSAGE → ` +
                    `${JSON.stringify(
                        message
                    )}`
                );
            }
        );


        // ===================================================
        // DISCONNECT
        // ===================================================

        socket.on(
            "close",
            () =>
            {
                log(
                    `DISCONNECTED → ` +
                    `${socket.clientType} | ` +
                    `${socket.deviceId} | ` +
                    `${socket.clientName}`
                );
            }
        );


        // ===================================================
        // ERROR
        // ===================================================

        socket.on(
            "error",
            error =>
            {
                log(
                    `SOCKET ERROR → ` +
                    `${error.message}`
                );
            }
        );
    }
);


// =======================================================
// COUNTDOWN SERVER LOOP
// =======================================================

/*
 * Runs once per second.
 *
 * Node is the official source of truth.
 */
const countdownInterval =
    setInterval(
        () =>
        {
            if (
                countdown.state !==
                "running"
            )
            {
                return;
            }


            const now =
                Date.now();


            // -------------------------------------------
            // TIMER FINISHED
            // -------------------------------------------

            if (
                now >=
                countdown.endTimeMs
            )
            {
                completeCountdown();


                return;
            }


            // -------------------------------------------
            // RE-SYNC EVERY CLIENT
            // -------------------------------------------

            broadcastCountdownState();
        },

        1000
    );


// =======================================================
// WEBSOCKET HEARTBEAT
// =======================================================

/*
 * Detects browsers / Unity clients that disappeared
 * without closing cleanly.
 */
const heartbeatInterval =
    setInterval(
        () =>
        {
            for (
                const socket
                of wss.clients
            )
            {
                if (
                    socket.isAlive ===
                    false
                )
                {
                    log(
                        `TERMINATING DEAD CONNECTION → ` +
                        `${socket.deviceId}`
                    );


                    socket.terminate();


                    continue;
                }


                socket.isAlive =
                    false;


                socket.ping();
            }
        },

        30000
    );


// =======================================================
// CLEANUP
// =======================================================

wss.on(
    "close",
    () =>
    {
        clearInterval(
            heartbeatInterval
        );


        clearInterval(
            countdownInterval
        );
    }
);


// =======================================================
// START SERVER
// =======================================================

server.listen(
    PORT,
    HOST,
    () =>
    {
        console.log("");
        console.log(
            "=============================================="
        );

        console.log(
            " UNITY CEREMONY SERVER"
        );

        console.log(
            "=============================================="
        );


        console.log(
            `PORT: ${PORT}`
        );


        console.log("");


        console.log(
            `Local Admin:`
        );


        console.log(
            `http://localhost:${PORT}`
        );


        const addresses =
            getLocalIPs();


        for (
            const address
            of addresses
        )
        {
            console.log("");


            console.log(
                "Local Network Admin:"
            );


            console.log(
                `http://${address}:${PORT}`
            );


            console.log(
                "Local Unity WebSocket:"
            );


            console.log(
                `ws://${address}:${PORT}`
            );
        }


        console.log("");
        console.log(
            "=============================================="
        );


        console.log(
            "Countdown State: IDLE"
        );


        console.log(
            "Waiting for Admin / Unity connections..."
        );


        console.log(
            "=============================================="
        );


        console.log("");
    }
);