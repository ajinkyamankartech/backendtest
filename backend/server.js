const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");

const WebSocket = require("ws");
const { WebSocketServer } = WebSocket;


// =======================================================
// SETTINGS
// =======================================================

const PORT = 8080;
const HOST = "0.0.0.0";

const INDEX_FILE = path.join(
    __dirname,
    "public",
    "index.html"
);


// =======================================================
// COUNTDOWN STATE
// =======================================================

/*
 * The Node server is the authority.
 *
 * Unity/browser clients never own the official timer.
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
// LOCAL IP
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
// SEND
// =======================================================

function sendJson(socket, message)
{
    if (
        socket.readyState !==
        WebSocket.OPEN
    )
    {
        return;
    }


    socket.send(
        JSON.stringify(message)
    );
}


// =======================================================
// BROADCAST TO EVERY CONNECTION
// =======================================================

function broadcastToAll(message)
{
    const json =
        JSON.stringify(message);


    for (const client of wss.clients)
    {
        if (
            client.readyState ===
            WebSocket.OPEN
        )
        {
            client.send(json);
        }
    }
}


// =======================================================
// BROADCAST TO UNITY ONLY
// =======================================================

function broadcastToUnity(message)
{
    const json =
        JSON.stringify(message);


    let count = 0;


    for (const client of wss.clients)
    {
        if (
            client.readyState ===
                WebSocket.OPEN &&
            client.clientType ===
                "unity"
        )
        {
            client.send(json);

            count++;
        }
    }


    return count;
}


// =======================================================
// CEREMONY EVENT
// =======================================================

function broadcastCeremonyEvent(eventName)
{
    const message = {

        type: "event",

        eventName: eventName

    };


    const receiverCount =
        broadcastToUnity(message);


    log(
        `EVENT "${eventName}" -> ` +
        `${receiverCount} Unity client(s)`
    );
}


// =======================================================
// COUNTDOWN SNAPSHOT
// =======================================================

function getCountdownState()
{
    const now =
        Date.now();


    let remainingSeconds = 0;


    if (
        countdown.state === "running"
    )
    {
        remainingSeconds =
            Math.max(
                0,
                (
                    countdown.endTimeMs -
                    now
                ) / 1000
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
// SEND COUNTDOWN STATE TO ONE CLIENT
// =======================================================

function sendCountdownState(socket)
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
    broadcastToAll(
        getCountdownState()
    );
}


// =======================================================
// START COUNTDOWN
// =======================================================

function startCountdown(durationSeconds)
{
    const duration =
        Number(durationSeconds);


    if (
        !Number.isFinite(duration) ||
        duration <= 0
    )
    {
        log(
            "Countdown start rejected - invalid duration."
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
        `COUNTDOWN STARTED: ${duration}s`
    );

    log(
        `End Time: ` +
        `${new Date(countdown.endTimeMs).toLocaleTimeString()}`
    );

    log(
        "========================================"
    );


    /*
     * Immediately synchronize everyone.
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
     * Prevent duplicate completion messages.
     */
    if (
        countdown.state !== "running"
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
     * First send authoritative completed state.
     *
     * Important for late joiners and normal clients.
     */
    broadcastCountdownState();


    /*
     * Extra immediate safeguard event.
     *
     * Unity CountdownManager can respond to this
     * immediately.
     */
    broadcastToAll({

        type:
            "countdown_completed"

    });
}


// =======================================================
// RESET COUNTDOWN
// =======================================================

function resetCountdown()
{
    countdown = {

        state: "idle",

        startTimeMs: 0,

        endTimeMs: 0,

        durationSeconds: 0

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
     * All Unity clients receive idle state.
     *
     * CountdownManager can then return them to TestA.
     */
    broadcastCountdownState();
}


// =======================================================
// WEBSOCKET CONNECTION
// =======================================================

wss.on(
    "connection",
    (socket, request) =>
    {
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
            `New WebSocket Connection: ${remoteAddress}`
        );


        // ===================================================
        // HEARTBEAT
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
        // MESSAGE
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
                        `Invalid JSON from ${remoteAddress}`
                    );

                    return;
                }


                // ===========================================
                // REGISTER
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
                        `REGISTERED | ` +
                        `${socket.clientType} | ` +
                        `${socket.deviceId} | ` +
                        `${socket.clientName}`
                    );


                    /*
                     * VERY IMPORTANT
                     *
                     * Every new/reconnecting client gets
                     * the current authoritative countdown.
                     */
                    sendCountdownState(
                        socket
                    );


                    return;
                }


                // ===========================================
                // NORMAL CEREMONY EVENT
                // ===========================================

                if (
                    message.type ===
                        "event" &&
                    typeof message.eventName ===
                        "string"
                )
                {
                    log(
                        `Admin Event: ` +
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
                        `Countdown start requested: ` +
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
                        "Countdown reset requested."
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
                        `STATUS | ` +
                        `${message.deviceId} | ` +
                        `${message.status}`
                    );


                    return;
                }


                // ===========================================
                // MANUAL COUNTDOWN STATE REQUEST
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


                log(
                    `Unknown message: ` +
                    `${JSON.stringify(message)}`
                );
            }
        );


        // ===================================================
        // CLOSE
        // ===================================================

        socket.on(
            "close",
            () =>
            {
                log(
                    `DISCONNECTED | ` +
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
                    `Socket Error: ${error.message}`
                );
            }
        );
    }
);


// =======================================================
// COUNTDOWN UPDATE LOOP
// =======================================================

/*
 * Runs once per second.
 *
 * Node remains the authority.
 *
 * Unity does its own visual countdown between syncs,
 * but gets corrected by the server every second.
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


            if (
                now >=
                countdown.endTimeMs
            )
            {
                completeCountdown();

                return;
            }


            /*
             * Re-sync all clients.
             */
            broadcastCountdownState();
        },
        1000
    );


// =======================================================
// WEBSOCKET HEARTBEAT
// =======================================================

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
                `Admin:`
            );

            console.log(
                `http://${address}:${PORT}`
            );


            console.log(
                `Unity WebSocket:`
            );

            console.log(
                `ws://${address}:${PORT}`
            );
        }


        console.log(
            "=============================================="
        );

        console.log(
            "Countdown State: IDLE"
        );

        console.log(
            "Waiting for connections..."
        );

        console.log("");
    }
);