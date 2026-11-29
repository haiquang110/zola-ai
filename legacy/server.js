import { Zalo, ThreadType, UserMessage, GroupEventType } from "zca-js";
import fs from "fs";

async function main() {
    const zalo = new Zalo();

    let credentials = {};

    // Kiểm tra và đọc file cookies
    try {
        if (fs.existsSync("./cookies.json")) {
            credentials = JSON.parse(fs.readFileSync("./cookies.json", "utf-8"));
        }
    } catch (error) {
        console.error("Lỗi đọc file cookies.json:", error);
    }

    const isValid = (credentials) => {
        return !!credentials.cookie && !!credentials.imei && !!credentials.userAgent;
    };

    let api;

    if (isValid(credentials)) {
        console.log("Đang đăng nhập bằng credentials...");
        api = await zalo.login(credentials);
    } else {
        console.log("Không tìm thấy credentials hợp lệ, bắt đầu đăng nhập bằng QR...");
        api = await zalo.loginQR(() => {
            console.log("QR Code đã được tạo, quét mã để đăng nhập.");
        });

        const context = api.getContext();

        // Lưu credentials vào file để tái sử dụng
        credentials = {
            imei: context.imei,
            userAgent: context.userAgent,
            cookie: context.cookie.toJSON()?.cookies
        };

        fs.writeFileSync("./cookies.json", JSON.stringify(credentials, null, 2), "utf-8");
        console.log("Credentials đã được lưu vào cookies.json.");
    }

    const { listener } = api;

    listener.on("message", async (message) => {
        console.log(`message: ${JSON.stringify(message)}`);
        // if (typeof message.data.content == "object") {
        //     console.log(JSON.stringify(message.data.content));
        // }

        // if (typeof message.data.content === "string") {
        //     // console.log("Nhận tin nhắn:", message.data.content, "từ:", message.threadId);

        //     switch (message.type) {
        //         case ThreadType.User:
        //             let command = getCommand(message.data.content);
        //             // if (detectBadWords(message.data.content)) {
        //             //     await api.sendMessage(
        //             //         {
        //             //             msg: "Ở đây xếp tao không cho nói tục",
        //             //             quote: message, // the message object to reply to (optional)
        //             //         },
        //             //         message.threadId,
        //             //         message.type, // ThreadType.User
        //             //     );
        //             // } else {
        //             //     if (command != null) {
        //             //         try {
        //             //             await api.sendMessage(`Mi đã gửi tin nhắn với nội dung "${message.data.content}" cho ta, command ${command}`, message.threadId, message.type);
        //             //             console.log("Đã phản hồi:", message.data.content);
        //             //         } catch (err) {
        //             //             console.error("Lỗi khi gửi tin nhắn:", err);
        //             //         }
        //             //     }
        //             // }
        //             console.log(`content: ${message.data.content}, uidFrom: ${message.data.uidFrom}, msgId: ${message.data.msgId}`);
        //             break;

        //         case ThreadType.Group:
        //             // await api.sendMessage(
        //             //     {
        //             //         msg: message.data.content,
        //             //         quote: message, // the message object to reply to (optional)
        //             //     },f
        //             //     message.threadId,
        //             //     message.type, // ThreadType.User
        //             // );
        //             // if (detectBadWords(message.data.content)) {
        //             //     await api.sendMessage(
        //             //         {
        //             //             msg: "Ở đây xếp tao không cho nói bậy",
        //             //             quote: message, // the message object to reply to (optional)
        //             //         },
        //             //         message.threadId,
        //             //         message.type, // ThreadType.User
        //             //     );
        //             // }
        //             // try {
        //             //     api.deleteMessage(message, true).then().catch();
        //             // } catch (error) {

        //             // }
        //             // console.log(message.data.userId);
        //             // if (message.data.userId != 0) {
        //             //     api.deleteMessage(message, false).then(console.log).catch(console.error);
        //             // }

        //             // 

        //             // console.log("Nhận tin nhắn:", message.data.content, "từ:", message.threadId);

        //             // await api.sendMessage(
        //             //     {
        //             //         msg: "Ở đây xếp tao không cho nói bậy",
        //             //         quote: message, // the message object to reply to (optional)
        //             //     },
        //             //     message.threadId,
        //             //     message.type, // ThreadType.User
        //             // );

        //             console.log(`content: ${message.data.content}, uidFrom: ${message.data.uidFrom}, msgId: ${message.data.msgId}`);
        //             break;

        //         default:
        //             break;
        //     }
        // }
    });

    //
    listener.on("reaction", (reaction) => {
        console.log(`reaction: ${JSON.stringify(reaction)}`);
    });

    listener.on("group_event", (data) => {
        if (data.type == GroupEventType.JOIN_REQUEST) {
            // sự kiện yêu cầu tham gia
        } else {
            // các sự kiện khác
        }

        console.log(`group_event: ${JSON.stringify(group_event)}`);

    });

    listener.on("undo", (undo) => {
        console.log(`undo: ${JSON.stringify(undo)}`);
    });

    listener.onConnected(() => {
        console.log("Đã kết nối với Zalo API.");
    });

    listener.onClosed(() => {
        console.log("Kết nối đã đóng.");
    });

    listener.onError((error) => {
        console.error("Lỗi:", error);
    });

    listener.start();

    function getCommand(text) {
        if (text.startsWith('!')) {
            return text.substring(1).trim(); // Lấy phần sau '!'
        }
        return null; // Không có command
    }

    function removeAccentsAndNormalize(text) {
        return text.normalize("NFD") // Tách dấu
            .replace(/[\u0300-\u036f]/g, "") // Xóa dấu
            .toLowerCase()
            .replace(/(.)\1+/g, "$1"); // Loại bỏ ký tự lặp lại
    }

    function detectBadWords(text) {
        const badWords = ["cặc", "cặt", "lồn", "đm", "đmm", "địt", "đjt", "cac", "cat", "lon", "buồi", "lô`n", "Cặc", "Cặt", "Lồn", "dm"]; // Danh sách từ tục tĩu
        // const words = text.toLowerCase().split(/\s+/); // Chuyển thành chữ thường & tách từng từ
        const normalizedText = removeAccentsAndNormalize(text); // Chuẩn hóa đầu vào
        for (let word of badWords) {
            if (normalizedText.includes(word)) {
                return true; // Phát hiện từ cấm
            }
        }
        return false; // Không có từ tục tĩu
    }
}

// Gọi hàm main để chạy chương trình
main().catch(console.error);
