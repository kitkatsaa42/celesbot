const { google } = require('googleapis');

// Expects env vars:
// - GOOGLE_SERVICE_ACCOUNT_JSON : JSON string of the service account key file
// - GOOGLE_SHEET_ID : the spreadsheet ID to append to

function getJwtClient() {
    const keyJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
    if (!keyJson) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON not set');
    let key;
    try {
        key = JSON.parse(keyJson);
    } catch (e) {
        throw new Error('Invalid GOOGLE_SERVICE_ACCOUNT_JSON');
    }
    const scopes = ['https://www.googleapis.com/auth/spreadsheets'];
    return new google.auth.JWT(key.client_email, null, key.private_key, scopes);
}

async function appendRows(rows, range = 'Sheet1!A1') {
    const sheetId = process.env.GOOGLE_SHEET_ID;
    if (!sheetId) throw new Error('GOOGLE_SHEET_ID not set');
    const auth = getJwtClient();
    const sheets = google.sheets({ version: 'v4', auth });
    await auth.authorize();

    const resource = { values: rows };
    return sheets.spreadsheets.values.append({
        spreadsheetId: sheetId,
        range,
        valueInputOption: 'RAW',
        insertDataOption: 'INSERT_ROWS',
        resource
    });
}

module.exports = { appendRows };
