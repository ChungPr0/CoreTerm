# CoreTerm

[![Release](https://img.shields.io/github/v/release/ChungPr0/CoreTerm?label=release)](https://github.com/ChungPr0/CoreTerm/releases)
[![Build](https://img.shields.io/github/actions/workflow/status/ChungPr0/CoreTerm/release.yml?branch=main)](https://github.com/ChungPr0/CoreTerm/actions/workflows/release.yml)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64-0078D4)](https://github.com/ChungPr0/CoreTerm/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-emerald)](LICENSE)

[English](README.md) | **Tiếng Việt**

CoreTerm là ứng dụng làm việc gọn nhẹ trên Windows, tích hợp terminal đa tab, quản lý SSH, trình truyền tệp SFTP hai khung, trình chỉnh sửa tệp, kho khóa SSH và máy chủ MCP trong cùng một giao diện duy nhất.

## CoreTerm làm được gì

### Terminal đa tab
- Chạy song song PowerShell, PowerShell 7, Command Prompt, Git Bash, WSL và các shell tùy chỉnh trên nhiều tab.
- Mở tab với quyền Administrator ngay trong cửa sổ thông thường mà không cần khởi động lại ứng dụng.
- Tìm kiếm nhanh nội dung trên terminal, nhân bản tab và tự động khôi phục phiên làm việc trước đó khi mở lại ứng dụng.

### Quản lý SSH và chuyển tiếp cổng
- Phân loại máy chủ theo nhóm và thẻ, đồng thời truy cập nhanh bất kỳ máy chủ nào qua bảng lệnh.
- Tự động xác thực dấu vân tay khóa máy chủ và cảnh báo rõ ràng khi khóa máy chủ thay đổi.
- Tự động kết nối lại các phiên SSH bị gián đoạn để duy trì công việc liên tục.
- Tạo và quản lý đường hầm chuyển tiếp cổng Local, Remote và Dynamic SOCKS5 kèm kiểm tra xung đột cổng trước khi kết nối.

### SFTP hai khung và trình duyệt tệp
- Duyệt thư mục trên máy tính và máy chủ từ xa ở tab riêng hoặc khung chia đôi đồng bộ trực tiếp với tab SSH đang mở.
- Kéo thả tệp và thư mục để truyền dữ liệu với hàng đợi hỗ trợ tạm dừng, tiếp tục và hủy tác vụ.
- Tùy chọn cách xử lý khi trùng tệp: hỏi trước, ghi đè, truyền tiếp, đổi tên hoặc bỏ qua.
- Thay đổi quyền tệp từ xa bằng POSIX chmod và bật chế độ Sudo khi cần thao tác trên tệp hệ thống yêu cầu quyền cao hơn.

### Trình chỉnh sửa mã và văn bản tích hợp
- Mở và chỉnh sửa trực tiếp tệp cục bộ hoặc tệp SFTP từ xa ngay trong tab mà không cần phần mềm bên ngoài.
- Hỗ trợ tô sáng cú pháp, tìm kiếm và thay thế theo biểu thức chính quy, nhảy tới số dòng, chuyển đổi định dạng xuống dòng LF và CRLF cùng chế độ khóa chỉ đọc.

### Kho khóa SSH và bảo mật
- Tạo khóa SSH chuẩn Ed25519 và RSA-4096 hoặc nhập khóa có sẵn vào một kho quản lý tập trung.
- Lưu trữ mật khẩu và cụm mật khẩu an toàn trong Windows Credential Manager, đồng thời xóa sạch dữ liệu nhạy cảm khỏi bộ nhớ sau khi sử dụng.
- Kiểm tra tính toàn vẹn của bản cập nhật bằng mã băm SHA-256 trước khi cài đặt.

### Máy chủ MCP tích hợp cho AI Agent
- Kết nối trợ lý AI và các trình khách MCP với CoreTerm qua giao thức stdio hoặc HTTP.
- Cho phép công cụ AI thực thi lệnh SSH, đọc nội dung tab terminal đang mở, thao tác tệp SFTP và quản lý đường hầm chuyển tiếp cổng.
- Kiểm soát hoàn toàn mọi thao tác nhờ hộp thoại phê duyệt trực tiếp, tự động ẩn thông tin nhạy cảm và bảng theo dõi hoạt động theo thời gian thực.

### Tích hợp Windows và cá nhân hóa
- Mở nhanh bất kỳ thư mục nào từ Windows Explorer thông qua tùy chọn **Open in CoreTerm** trong menu chuột phải.
- Hỗ trợ khởi động cùng Windows, tùy biến giao diện, phông chữ và phím tắt theo thói quen sử dụng.
- Chuyển đổi liền mạch giữa tiếng Anh và tiếng Việt trên toàn bộ giao diện.

## Tải xuống

Tải phiên bản mới nhất cho Windows 64-bit tại [GitHub Releases](https://github.com/ChungPr0/CoreTerm/releases):

- **Trình cài đặt NSIS** — Bản cài đặt tiêu chuẩn có hỗ trợ cập nhật tự động trong ứng dụng.
- **Trình cài đặt MSI** — Gói Windows Installer phù hợp cho triển khai hệ thống.
- **Bản Portable** — Một tệp thực thi duy nhất, sử dụng ngay không cần cài đặt.

Yêu cầu Windows 10 hoặc Windows 11 64-bit, đã bật Microsoft Edge WebView2 Runtime và Windows OpenSSH Client.

## Giấy phép

[MIT](LICENSE) © ChungPr0
