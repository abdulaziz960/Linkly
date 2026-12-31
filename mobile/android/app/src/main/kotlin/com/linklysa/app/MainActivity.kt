package com.linklysa.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.ByteArrayOutputStream

class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        // A picture with a transparent background as a JPEG on white (lib/products.dart).
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "linkly/pictures").setMethodCallHandler { call, result ->
            val bytes = call.arguments as? ByteArray
            val picture = bytes?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }
            if (picture == null) {
                result.error("unreadable", null, null)
            } else {
                val page = Bitmap.createBitmap(picture.width, picture.height, Bitmap.Config.ARGB_8888)
                Canvas(page).apply {
                    drawColor(Color.WHITE)
                    drawBitmap(picture, 0f, 0f, null)
                }
                result.success(ByteArrayOutputStream().also { page.compress(Bitmap.CompressFormat.JPEG, 85, it) }.toByteArray())
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // The server sends to this channel (lib/fcm.ts); high importance makes the message pop up with a sound.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel("messages", "رسائل العملاء", NotificationManager.IMPORTANCE_HIGH)
            )
        }
    }
}
