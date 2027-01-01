package io.github.samiifound.earshot;

import android.util.Log;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Iterator;
import java.util.Locale;
import java.util.regex.Pattern;
import java.util.regex.PatternSyntaxException;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The 3D drawing of each model of earbuds. Most come with the app; a newer one is downloaded and kept.
 * The page asks for it like for any other file, on a thread where waiting is fine.
 */
final class ModelFiles {
    /** The files that come with the app. */
    interface BuiltIn {
        InputStream open(String name) throws IOException;
    }

    static final String SOURCE =
            "https://raw.githubusercontent.com/samiifound/Earshot/main/models/";
    private static final String CATALOG = "models.json";
    private static final String PLAIN = "plain"; // stands in for earbuds without a drawing
    private static final long ASK_AGAIN = 600_000; // if there was no answer or no drawing
    private static final int TIMEOUT = 15000;

    private final File folder;
    private final BuiltIn builtIn;
    private final String source;
    private long askedAt;

    ModelFiles(File folder, BuiltIn builtIn, String source) {
        this.folder = folder;
        this.builtIn = builtIn;
        this.source = source;
    }

    /** The key of the model with this Bluetooth name or else this product number, or null. */
    static String find(JSONObject catalog, String name, String product) {
        for (Iterator<String> keys = catalog.keys(); keys.hasNext(); ) {
            String key = keys.next();
            String match = catalog.optJSONObject(key).optString("match");
            if (Pattern.compile(match, Pattern.CASE_INSENSITIVE).matcher(name).find()) return key;
        }
        for (Iterator<String> keys = catalog.keys(); keys.hasNext(); ) {
            String key = keys.next();
            JSONArray products = catalog.optJSONObject(key).optJSONArray("products");
            for (int i = 0; products != null && i < products.length(); i++) {
                if (products.optString(i).equals(product)) return key;
            }
        }
        return null;
    }

    /** All that the page needs to draw this model. "null" if there is no drawing of it yet. */
    synchronized InputStream describe(String name, String product) {
        String answer = "null";
        try {
            JSONObject model = get(name, product);
            if (model != null) answer = model.toString();
        } catch (IOException | JSONException | NoSuchAlgorithmException
                | PatternSyntaxException | NullPointerException e) {
            Log.i("Earshot", "No drawing for " + name + ": " + e.getMessage());
        }
        return new ByteArrayInputStream(answer.getBytes(StandardCharsets.UTF_8));
    }

    /** Every model with a drawing: its name, and a tint for each of its colours. */
    synchronized InputStream list() {
        JSONArray models = new JSONArray();
        try {
            JSONObject catalog = catalogIn(builtIn.open(CATALOG));
            File kept = fileOf(CATALOG);
            JSONObject newer = kept.exists() ? catalogIn(new FileInputStream(kept)) : new JSONObject();
            addTo(models, catalog, null);
            addTo(models, newer, catalog);
        } catch (IOException | JSONException e) {
            Log.i("Earshot", "No list of the drawings: " + e.getMessage());
        }
        return new ByteArrayInputStream(models.toString().getBytes(StandardCharsets.UTF_8));
    }

    private static void addTo(JSONArray models, JSONObject catalog, JSONObject listed)
            throws JSONException {
        for (Iterator<String> keys = catalog.keys(); keys.hasNext(); ) {
            String key = keys.next();
            if (key.equals(PLAIN) || listed != null && listed.has(key)) continue;
            JSONObject model = catalog.getJSONObject(key);
            JSONArray tints = model.optJSONArray("tints");
            if (tints == null) {
                tints = new JSONArray();
                JSONObject colors = model.getJSONObject("colors");
                for (Iterator<String> names = colors.keys(); names.hasNext(); ) {
                    tints.put(colors.getJSONObject(names.next()).getJSONArray("chip").get(0));
                }
            }
            models.put(new JSONObject().put("name", model.getString("title")).put("colors", tints));
        }
    }

    /** One of the files that describe() has named. */
    InputStream open(String file) throws IOException {
        File kept = fileOf(file);
        return kept.exists() ? new FileInputStream(kept) : builtIn.open(file);
    }

    private JSONObject get(String name, String product)
            throws IOException, JSONException, NoSuchAlgorithmException {
        JSONObject catalog = catalogIn(builtIn.open(CATALOG));
        if (find(catalog, name, product) == null) {
            File kept = fileOf(CATALOG);
            if (kept.exists()) catalog = catalogIn(new FileInputStream(kept));
        }
        if (find(catalog, name, product) == null && mayAsk()) {
            byte[] news = download(CATALOG);
            catalog = catalogIn(new ByteArrayInputStream(news));
            write(CATALOG, news);
        }
        String key = find(catalog, name, product);
        if (key == null) return null;
        JSONObject model = new JSONObject(catalog.getJSONObject(key).toString());
        JSONArray files = model.optJSONArray("files");
        JSONArray paths = new JSONArray();
        for (int i = 0; files != null && i < files.length(); i++) {
            JSONObject file = files.getJSONObject(i);
            keep(file.getString("name"), file.getString("sha256"));
            paths.put("models/" + file.getString("name"));
        }
        return model.put("files", paths).put("id", key);
    }

    private boolean mayAsk() {
        long now = System.nanoTime() / 1_000_000;
        if (askedAt != 0 && now - askedAt < ASK_AGAIN) return false;
        askedAt = now;
        return true;
    }

    private static JSONObject catalogIn(InputStream file) throws IOException, JSONException {
        try (InputStream in = file) {
            return new JSONObject(new String(read(in), StandardCharsets.UTF_8));
        }
    }

    private void keep(String name, String sum) throws IOException, NoSuchAlgorithmException {
        try (InputStream in = open(name)) {
            if (sum.equals(sumOf(read(in)))) return;
        } catch (IOException e) {
            Log.i("Earshot", name + " isn't here yet");
        }
        byte[] data = download(name);
        if (!sum.equals(sumOf(data))) throw new IOException("The download is damaged");
        write(name, data);
    }

    private File fileOf(String name) throws IOException {
        if (!name.matches("[\\w-]+\\.(bin|json)")) throw new IOException("Not a drawing: " + name);
        return new File(folder, name);
    }

    private void write(String name, byte[] data) throws IOException {
        folder.mkdirs();
        try (OutputStream out = new FileOutputStream(fileOf(name))) {
            out.write(data);
        }
    }

    private static String sumOf(byte[] data) throws NoSuchAlgorithmException {
        StringBuilder sum = new StringBuilder();
        for (byte part : MessageDigest.getInstance("SHA-256").digest(data)) {
            sum.append(String.format(Locale.ROOT, "%02x", part));
        }
        return sum.toString();
    }

    private byte[] download(String name) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(source + name).openConnection();
        connection.setConnectTimeout(TIMEOUT);
        connection.setReadTimeout(TIMEOUT);
        connection.setRequestProperty("User-Agent", "Earshot");
        try (InputStream in = connection.getInputStream()) {
            return read(in);
        } finally {
            connection.disconnect();
        }
    }

    private static byte[] read(InputStream in) throws IOException {
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        byte[] piece = new byte[65536];
        int count;
        while ((count = in.read(piece)) >= 0) data.write(piece, 0, count);
        return data.toByteArray();
    }
}
