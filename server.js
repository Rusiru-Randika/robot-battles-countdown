import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';

dotenv.config();

import { initializeApp } from "firebase/app";
import { getDatabase, ref, update, get, child, set } from "firebase/database";

const firebaseConfig = {
  apiKey: process.env.FIREBASE_API_KEY,
  authDomain: process.env.FIREBASE_AUTH_DOMAIN,
  databaseURL: process.env.FIREBASE_DATABASE_URL,
  projectId: process.env.FIREBASE_PROJECT_ID,
  storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.FIREBASE_APP_ID,
  measurementId: process.env.FIREBASE_MEASUREMENT_ID
};

const firebase = initializeApp(firebaseConfig);
const database = getDatabase(firebase);

const port = process.env.PORT || 5000;
const app = express();

app.use(express.json());
app.use(cors());

// ============ SERVER STATE VARIABLES ============

// Single Game Timer
app.locals.gameStartTime = 0;
app.locals.gameStartTimeRunner = 0;
app.locals.gameTimer = null;

// Next battle details - CLEAN STATE, NO AUTO-SELECTION
app.locals.nextBattle = {
    team1: { id: "", name: "", leader: "", logo: "" },
    team2: { id: "", name: "", leader: "", logo: "" },
    team3: { id: "", name: "", leader: "", logo: "" },
    battleTitle: "",
    isThreeTeam: false
};

// ============ TIMER FUNCTIONS ============

function gameCountdown() {
    if (app.locals.gameStartTimeRunner <= 0) {
        clearInterval(app.locals.gameTimer);
        app.locals.gameTimer = null;
        console.log("Game countdown finished!");
        // Update Firebase when countdown finishes
        update(ref(database, '/'), {
            gameStartTime: 0,
            gameRunning: false
        });
    } else {
        app.locals.gameStartTimeRunner--;
        // Update Firebase with current countdown time
        update(ref(database, '/'), {
            gameStartTime: app.locals.gameStartTimeRunner,
            gameRunning: true
        });
    }
    console.log(`Game starts in: ${app.locals.gameStartTimeRunner} seconds`);
}

// ============ TIMER ENDPOINTS ============

app.post("/setGameStartTime", (req, res) => {
    app.locals.gameStartTime = req.body.gameStartTime;
    app.locals.gameStartTimeRunner = app.locals.gameStartTime;
    console.log(`Game start time set to: ${app.locals.gameStartTimeRunner} seconds`);
    
    // Update Firebase with the new time
    update(ref(database, '/'), {
        gameStartTime: app.locals.gameStartTimeRunner,
        gameRunning: false
    });
    
    res.json({ message: "Game start time set successfully", gameStartTime: app.locals.gameStartTime });
});

app.post("/startGameTimer", (req, res) => {
    clearInterval(app.locals.gameTimer);
    app.locals.gameTimer = setInterval(gameCountdown, 1000);
    console.log("Game timer started");
    
    // Update Firebase to indicate timer is running
    update(ref(database, '/'), {
        gameStartTime: app.locals.gameStartTimeRunner,
        gameRunning: true
    });
    
    res.json({ message: "Game timer started", running: true });
});

app.post("/stopGameTimer", (req, res) => {
    clearInterval(app.locals.gameTimer);
    app.locals.gameTimer = null;
    console.log("Game timer stopped");
    
    // Update Firebase to indicate timer is stopped
    update(ref(database, '/'), {
        gameStartTime: app.locals.gameStartTimeRunner,
        gameRunning: false
    });
    
    res.json({ message: "Game timer stopped", running: false });
});

app.put("/resetGameTimer", (req, res) => {
    clearInterval(app.locals.gameTimer);
    app.locals.gameTimer = null;
    app.locals.gameStartTimeRunner = app.locals.gameStartTime;
    console.log("Game timer reset");
    
    // Update Firebase with reset time
    update(ref(database, '/'), {
        gameStartTime: app.locals.gameStartTimeRunner,
        gameRunning: false
    });
    
    res.json({ message: "Game timer reset", gameStartTime: app.locals.gameStartTime });
});

// ============ REAL-TIME TIMER ENDPOINT ============

app.get('/timer', (req, res) => {
    res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Cache-Control'
    });
    
    res.write('data: Connected to timer\n\n');

    const timerInterval = setInterval(() => {
        const data = {
            gameStartTime: app.locals.gameStartTimeRunner,
            gameRunning: !!app.locals.gameTimer,
            nextBattleUpdate: true, // This triggers frontend to refresh next battle
            timestamp: Date.now() // For detecting changes
        };

        res.write(`data: ${JSON.stringify(data)}\n\n`);
    }, 1000);

    req.on('close', () => {
        clearInterval(timerInterval);
        res.end();
        console.log('Timer client disconnected');
    });
});

// ============ TEAM MANAGEMENT ENDPOINTS ============

app.get("/teams", async (req, res) => {
    try {
        console.log("Fetching teams from database...");
        const teams = await getTeams();
        console.log("Teams fetched:", Object.keys(teams).length, "teams found");
        res.json(teams);
    } catch (error) {
        console.error("Error fetching teams:", error);
        res.status(500).json({ error: "Failed to fetch teams" });
    }
});

// ============ NEXT BATTLE ENDPOINTS (MAIN FUNCTIONALITY) ============

app.post("/setNextBattle", async (req, res) => {
    try {
        const details = req.body;
        console.log("Setting next battle with details:", details);
        
        // Validate required fields
        if (!details.team1 || !details.team2) {
            return res.status(400).json({ error: "Team1 and Team2 are required" });
        }

        // Update local state - NO AUTO-SELECTION LOGIC
        app.locals.nextBattle.team1 = details.team1;
        app.locals.nextBattle.team2 = details.team2;
        app.locals.nextBattle.team3 = details.team3 || { id: "", name: "", leader: "", logo: "" };
        app.locals.nextBattle.battleTitle = details.battleTitle || "";
        app.locals.nextBattle.isThreeTeam = !!(details.team3 && details.team3.id);
        
        // Save to Firebase database for persistence
        await update(ref(database, '/'), {
            nextBattle: app.locals.nextBattle
        });
        
        console.log("Next battle saved successfully:", app.locals.nextBattle);
        res.json({ 
            message: "Next battle set successfully", 
            nextBattle: app.locals.nextBattle 
        });
    } catch (error) {
        console.error("Error setting next battle:", error);
        res.status(500).json({ error: "Failed to set next battle: " + error.message });
    }
});

app.get("/getNextBattle", (req, res) => {
    try {
        console.log("Getting next battle:", app.locals.nextBattle);
        // Return clean data - NO AUTO-SELECTION
        res.json(app.locals.nextBattle);
    } catch (error) {
        console.error("Error getting next battle:", error);
        res.status(500).json({ error: "Failed to get next battle" });
    }
});

// ============ DATABASE FUNCTIONS ============

async function getTeams() {
    const dbRef = ref(database);
    try {
        const snapshot = await get(child(dbRef, 'teams/'));
        if (snapshot.exists()) {
            return snapshot.val();
        } else {
            console.log("No teams found in database");
            return {};
        }
    } catch (error) {
        console.error("Error fetching teams:", error);
        return {};
    }
}

// ============ INITIALIZATION ============

async function initializeNextBattle() {
    try {
        const dbRef = ref(database);
        const snapshot = await get(child(dbRef, 'nextBattle'));
        if (snapshot.exists()) {
            app.locals.nextBattle = snapshot.val();
            console.log("Next battle loaded from database:", app.locals.nextBattle);
        } else {
            console.log("No next battle data in database, using clean defaults");
        }
    } catch (error) {
        console.error("Error loading next battle from database:", error);
    }
}

async function initializeTimer() {
    try {
        const dbRef = ref(database);
        const snapshot = await get(child(dbRef, 'gameStartTime'));
        if (snapshot.exists()) {
            app.locals.gameStartTimeRunner = snapshot.val();
            console.log("Timer state loaded from database:", app.locals.gameStartTimeRunner);
        }
        
        const runningSnapshot = await get(child(dbRef, 'gameRunning'));
        if (runningSnapshot.exists() && runningSnapshot.val()) {
            // If timer was running when server stopped, restart it
            app.locals.gameTimer = setInterval(gameCountdown, 1000);
            console.log("Timer restarted from database state");
        }
    } catch (error) {
        console.error("Error loading timer state from database:", error);
    }
}

// ============ ERROR HANDLING ============

app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).json({ error: 'Something went wrong!' });
});

// ============ SERVER START ============

async function startServer() {
    try {
        await initializeNextBattle();
        await initializeTimer();
        console.log("✅ SINGLE TIMER BACKEND initialization complete - BACKEND HANDLES TIMER");
        
        app.listen(port, () => {
            console.log(`🚀 SINGLE TIMER Robot Battles Server started on port ${port}`);
            console.log(`👥 Teams endpoint: http://localhost:${port}/teams`);
            console.log(`⚔️  Next Battle endpoint: http://localhost:${port}/getNextBattle`);
            console.log(`🔧 Set Next Battle endpoint: http://localhost:${port}/setNextBattle`);
            console.log(`📊 Timer endpoint: http://localhost:${port}/timer`);
            console.log(`⏱️  Game Timer Controls: /setGameStartTime, /startGameTimer, /stopGameTimer, /resetGameTimer`);
            console.log("");
            console.log("💡 Frontend should set VITE_API_BASE_URL=http://localhost:" + port);
            console.log("🔒 NO AUTO-SELECTION - Teams must be manually selected by admin");
            console.log("⏰ BACKEND TIMER - Server handles countdown and updates Firebase");
        });
    } catch (error) {
        console.error("❌ Failed to start server:", error);
        process.exit(1);
    }
}

startServer();