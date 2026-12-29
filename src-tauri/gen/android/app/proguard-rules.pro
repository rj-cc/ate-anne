# Keep Ate Anne's Tauri Android plugin, activity, and invoke argument classes across R8
-keep class com.rjcc.ateanne.MainActivity { *; }
-keep class com.rjcc.ateanne.AteAnneStoragePlugin { *; }
-keep @app.tauri.annotation.TauriPlugin class * { *; }
-keep @app.tauri.annotation.InvokeArg class * { *; }
-keepclassmembers class * {
    @app.tauri.annotation.Command <methods>;
    @app.tauri.annotation.ActivityCallback <methods>;
    @app.tauri.annotation.PermissionCallback <methods>;
}
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
