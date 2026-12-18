#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <EventKit/EventKit.h>
#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>

typedef void (*AnnoTodoCallback)(void *, const char *);
typedef void (^AnnoErrorCompletion)(NSString *);

@interface AnnoNotificationDelegate : NSObject <UNUserNotificationCenterDelegate>
@end

@implementation AnnoNotificationDelegate
- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions))completion {
    completion(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionSound);
}
@end

static NSString *AnnoString(NSDictionary *data, NSString *key) {
    id value = data[key];
    return [value isKindOfClass:NSString.class] ? value : @"";
}

static void SyncNotification(NSDictionary *task, NSDate *date, AnnoErrorCompletion done) {
    UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
    static AnnoNotificationDelegate *delegate;
    if (!delegate) delegate = [AnnoNotificationDelegate new];
    center.delegate = delegate;
    NSString *identifier = [@"anno.todo." stringByAppendingString:AnnoString(task, @"id")];
    BOOL enabled = [task[@"notify"] boolValue] && ![task[@"completed"] boolValue];
    if (!enabled || !date || [date timeIntervalSinceNow] <= 0) {
        [center removePendingNotificationRequestsWithIdentifiers:@[identifier]];
        done(nil);
        return;
    }
    [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert | UNAuthorizationOptionSound
        completionHandler:^(BOOL granted, NSError *error) {
        if (!granted || error) {
            done(@"无法安排提醒，请在系统设置中允许 Anno 发送通知。");
            return;
        }
        NSTimeInterval remaining = [date timeIntervalSinceNow];
        if (remaining <= 0) {
            [center removePendingNotificationRequestsWithIdentifiers:@[identifier]];
            done(nil);
            return;
        }
        UNMutableNotificationContent *content = [UNMutableNotificationContent new];
        content.title = AnnoString(task, @"title");
        content.sound = UNNotificationSound.defaultSound;
        UNTimeIntervalNotificationTrigger *trigger = [UNTimeIntervalNotificationTrigger
            triggerWithTimeInterval:MAX(1, remaining) repeats:NO];
        [center addNotificationRequest:[UNNotificationRequest requestWithIdentifier:identifier
            content:content trigger:trigger] withCompletionHandler:^(NSError *scheduleError) {
            done(scheduleError ? @"系统提醒安排失败，请编辑待办后重新保存。" : nil);
        }];
    }];
}

static void SyncCalendar(NSDictionary *task, NSDate *date, NSMutableDictionary *result, dispatch_block_t done) {
    NSString *existing = AnnoString(task, @"calendarEventId");
    BOOL enabled = [task[@"calendar"] boolValue] && date != nil;
    if (!enabled && !existing.length) {
        done();
        return;
    }
    EKEventStore *store = [EKEventStore new];
    NSURL *link = [NSURL URLWithString:[@"anno-todo://task/" stringByAppendingString:AnnoString(task, @"id")]];
    void (^write)(BOOL, NSError *) = ^(BOOL granted, NSError *accessError) {
        if (!granted || accessError) {
            result[@"calendarError"] = @"无法同步日历，请在系统设置中允许 Anno 访问日历。";
            done();
            return;
        }
        EKEvent *event = existing.length ? [store eventWithIdentifier:existing] : nil;
        if (event && ![event.URL isEqual:link]) event = nil;
        if (!event && enabled) {
            EKCalendar *calendar = store.defaultCalendarForNewEvents;
            if (!calendar) {
                result[@"calendarError"] = @"没有可写入的日历，请在 macOS 日历中设置默认日历。";
                done();
                return;
            }
            // Recover if Calendar saved an event but Anno did not receive its identifier.
            NSDate *start = [date dateByAddingTimeInterval:-86400];
            NSDate *end = [date dateByAddingTimeInterval:86400];
            NSPredicate *predicate = [store predicateForEventsWithStartDate:start endDate:end calendars:@[calendar]];
            for (EKEvent *candidate in [store eventsMatchingPredicate:predicate]) {
                if ([candidate.URL isEqual:link]) { event = candidate; break; }
            }
            if (!event) {
                event = [EKEvent eventWithEventStore:store];
                event.calendar = calendar;
            }
        }
        NSError *error = nil;
        if (enabled) {
            event.title = AnnoString(task, @"title");
            event.URL = link;
            event.allDay = [task[@"allDay"] boolValue];
            event.startDate = date;
            event.endDate = event.allDay
                ? [NSCalendar.currentCalendar dateByAddingUnit:NSCalendarUnitDay value:1 toDate:date options:0]
                : [date dateByAddingTimeInterval:1800];
            if ([store saveEvent:event span:EKSpanThisEvent commit:YES error:&error]) {
                result[@"calendarEventId"] = event.eventIdentifier ?: @"";
            }
        } else if (!event || [store removeEvent:event span:EKSpanThisEvent commit:YES error:&error]) {
            result[@"calendarEventId"] = @"";
        }
        if (error) result[@"calendarError"] = @"日历更新失败，请检查日历账户后重试。";
        done();
    };
    if (@available(macOS 14.0, *)) {
        [store requestFullAccessToEventsWithCompletion:write];
    } else {
        [store requestAccessToEntityType:EKEntityTypeEvent completion:write];
    }
}

void anno_sync_todo(const char *payload, void *context, AnnoTodoCallback callback) {
    NSData *data = [NSData dataWithBytes:payload length:strlen(payload)];
    NSDictionary *task = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
    dispatch_async(dispatch_get_main_queue(), ^{
        if (![task isKindOfClass:NSDictionary.class]) {
            callback(context, "{}");
            return;
        }
        NSNumber *timestamp = task[@"timestamp"];
        NSDate *date = [timestamp isKindOfClass:NSNumber.class]
            ? [NSDate dateWithTimeIntervalSince1970:timestamp.doubleValue / 1000] : nil;
        NSMutableDictionary *result = [NSMutableDictionary dictionary];
        void (^finish)(void) = ^{
            NSData *encoded = [NSJSONSerialization dataWithJSONObject:result options:0 error:NULL];
            NSString *json = [[NSString alloc] initWithData:encoded encoding:NSUTF8StringEncoding];
            callback(context, json.UTF8String ?: "{}");
        };
        void (^calendar)(void) = ^{ SyncCalendar(task, date, result, finish); };
        if ([task[@"notify"] boolValue] || [task[@"hadNotification"] boolValue]) {
            SyncNotification(task, date, ^(NSString *error) {
                if (error) result[@"notificationError"] = error;
                dispatch_async(dispatch_get_main_queue(), calendar);
            });
        } else {
            calendar();
        }
    });
}

void anno_round_sticky_window(void *handle) {
    NSWindow *window = (__bridge NSWindow *)handle;
    window.opaque = NO;
    window.backgroundColor = NSColor.clearColor;
    window.contentView.wantsLayer = YES;
    window.contentView.layer.cornerRadius = 15;
    window.contentView.layer.masksToBounds = YES;
    [window invalidateShadow];
}

void anno_sticky_window_alpha(void *handle, double alpha) {
    NSWindow *window = (__bridge NSWindow *)handle;
    window.alphaValue = alpha;
}

void anno_show_sticky_window(void *handle) {
    NSWindow *window = (__bridge NSWindow *)handle;
    if (window.isMiniaturized) [window deminiaturize:nil];
    [NSApp activateIgnoringOtherApps:YES];
    [window orderFrontRegardless];
    [window makeKeyAndOrderFront:nil];
}

#import <LocalAuthentication/LocalAuthentication.h>
#import <Security/Security.h>
#import <string.h>

extern void *anno_vault_enclave_secret(const char *path, bool create, const void *context);

char *anno_vault_touch_id(const char *public_key, const char *key_path, bool create) {
    @autoreleasepool {
        LAContext *context = [[LAContext alloc] init];
        if (![context canEvaluatePolicy:LAPolicyDeviceOwnerAuthenticationWithBiometrics error:nil]) {
            return strdup("error:此 Mac 尚未设置 Touch ID");
        }
        NSData *publicData = [[NSData alloc] initWithBase64EncodedString:@(public_key) options:0];
        if (!publicData) return strdup("error:密码本密钥请求无效");
        NSDictionary *attributes = @{
            (__bridge id)kSecAttrKeyType: (__bridge id)kSecAttrKeyTypeRSA,
            (__bridge id)kSecAttrKeyClass: (__bridge id)kSecAttrKeyClassPublic
        };
        SecKeyRef transport = SecKeyCreateWithData((__bridge CFDataRef)publicData, (__bridge CFDictionaryRef)attributes, NULL);
        if (!transport) return strdup("error:无法读取密码本传输密钥");

        NSDictionary *identity = @{
            (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
            (__bridge id)kSecAttrService: @"com.meiyu.anno.password-vault",
            (__bridge id)kSecAttrAccount: @"device-key-v1",
            (__bridge id)kSecUseDataProtectionKeychain: @YES
        };
        NSMutableDictionary *query = [identity mutableCopy];
        query[(__bridge id)kSecReturnData] = @YES;
        query[(__bridge id)kSecUseAuthenticationContext] = context;
        context.localizedReason = @"解锁 Anno 密码本";
        CFTypeRef result = NULL;
        OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &result);
        NSData *secret = CFBridgingRelease(result);
        if (status == errSecItemNotFound || status == errSecMissingEntitlement) {
            secret = CFBridgingRelease(anno_vault_enclave_secret(key_path, create, (__bridge const void *)context));
            if (secret.length == 32) status = errSecSuccess;
        }
        if (status != errSecSuccess || secret.length != 32) {
            CFRelease(transport);
            if (status == errSecUserCanceled || status == errSecAuthFailed) return strdup("error:Touch ID 验证未完成");
            return strdup("error:无法使用 Touch ID 解锁，请检查系统中的 Touch ID 设置后再试");
        }
        CFDataRef encrypted = SecKeyCreateEncryptedData(transport, kSecKeyAlgorithmRSAEncryptionOAEPSHA256,
                                                        (__bridge CFDataRef)secret, NULL);
        CFRelease(transport);
        if (!encrypted) return strdup("error:无法保护密码本传输密钥");
        NSData *wrapped = CFBridgingRelease(encrypted);
        return strdup([[wrapped base64EncodedStringWithOptions:0] UTF8String]);
    }
}

bool anno_vault_forget_device_key(void) {
    @autoreleasepool {
        NSDictionary *query = @{
            (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
            (__bridge id)kSecAttrService: @"com.meiyu.anno.password-vault",
            (__bridge id)kSecAttrAccount: @"device-key-v1",
            (__bridge id)kSecUseDataProtectionKeychain: @YES
        };
        OSStatus status = SecItemDelete((__bridge CFDictionaryRef)query);
        return status == errSecSuccess || status == errSecItemNotFound || status == errSecMissingEntitlement;
    }
}
