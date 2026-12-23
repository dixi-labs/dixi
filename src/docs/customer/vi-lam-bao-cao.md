# Làm báo cáo trên Dixi

Trang này dành cho người **làm** báo cáo. Bạn mô tả báo cáo bằng lời, AI viết, Dixi chạy và cho xem thử, bạn kiểm số rồi mới phát hành.
Không cần học ngôn ngữ công thức, nhưng bạn phải biết con số đúng là bao nhiêu để kiểm.

Tên nút ghi bằng tiếng Anh, tên tiếng Việt để trong ngoặc. Nút nào chưa có tên tiếng Việt trên màn hình thì chỉ ghi tiếng Anh.

**Ai làm được gì**

| Vai trò | Làm được |
|---|---|
| **Viewer** (Người xem) | Mở, lọc, in, tải Excel |
| **Editor** (Người sửa) | Thêm: làm báo cáo mới và gửi bản nháp, làm mới số liệu, đặt lịch |
| **Report owner** (Chủ báo cáo) | Thêm: chia sẻ, đổi tên |
| **Admin** (Quản trị viên) | Thêm: kết nối nguồn số liệu, phát hành |

## 1. Có số liệu trước

- **Muốn thử ngay:** quản trị viên bấm **Load samples** ở khung **Get started** của trang **Reports** (Báo cáo). Dixi thêm bốn báo cáo mẫu
  và bảng `sample_sales`, đều là số hư cấu.
- **Số liệu của bạn:** quản trị viên kết nối cơ sở dữ liệu, Google Sheets hoặc Excel ở mục **Connections** (Kết nối).
  Cách làm: [connect-your-data.md](connect-your-data.md).
- **Chưa có ở đâu cả:** tạo bảng rồi nhập tay ở mục **Data entry** (Nhập liệu).

## 2. Mô tả báo cáo

Bấm **Build with AI** (Dựng bằng AI), rồi bấm **Start** (Bắt đầu) ở mục **Use any AI chat** (Dùng AI chat bất kỳ). Viết yêu cầu như
đang giao việc cho một người mới. Viết tiếng Việt được.

![Khung mô tả báo cáo và chọn số liệu](img/first-report-describe.png)

Một yêu cầu tốt trả lời đủ năm câu hỏi:

| Câu hỏi | Ví dụ |
|---|---|
| Ai đọc, để quyết định việc gì? | Trưởng vùng, họp sáng thứ Hai |
| Những chỉ số nào, tính ra sao? | Doanh thu trừ hàng trả lại; số đơn; giá trị trung bình một đơn |
| Xem theo chiều nào? | Theo tháng, theo cửa hàng |
| Khoảng thời gian, so với kỳ nào? | Tháng này đến hôm nay, so với cùng kỳ năm trước |
| Ai được thấy phần nào? | Mỗi trưởng vùng chỉ thấy vùng của mình |

Câu cuối rất quan trọng: thiếu câu đó, ai mở được báo cáo cũng thấy toàn bộ số liệu.

Bấm **Next: choose the data**, đặt tên báo cáo, chọn kết nối và bảng chính, rồi bấm **Generate brief**.

## 3. Đưa cho AI viết

1. Bấm **Copy and open ChatGPT** (Chép và mở ChatGPT), hoặc Gemini, Claude. Dán vào khung chat rồi gửi. Nội dung gửi đi có tên
   bảng, tên cột và các ghi chú trong sổ tay công ty có liên quan, **không có dòng số liệu nào**.
2. AI hỏi lại thì trả lời ngay trong khung chat.
3. Chép câu trả lời bằng nút **Copy** dưới câu trả lời, đừng bôi đen bằng chuột.
4. Dán vào Dixi, bấm **Check and preview**.

![Bản xem thử hiện ngay trong Dixi](img/first-report-preview.png)

Có lỗi thì Dixi viết sẵn tin nhắn để bạn gửi lại cho AI. Muốn đổi gì, ghi vào ô **Requested change**, rồi gửi yêu cầu mới vào đúng khung chat cũ.

## 4. Kiểm số, rồi phát hành

Chưa ai thấy báo cáo ngoài người gửi và quản trị viên. Trước khi phát hành, hãy kiểm:

- Tổng của một kỳ đã chốt có khớp con số bạn tin là đúng không?
- Số liệu gồm từ ngày nào đến ngày nào?
- Có tính nhầm phần phải loại ra không, ví dụ cửa hàng thử hoặc đơn huỷ?

Quản trị viên vào **Reports → Drafts**, bấm **Publish** (Phát hành), đọc phần ngày số liệu, đánh dấu ô xác nhận rồi bấm **Publish**.
Bạn là người sửa thì bản nháp chờ quản trị viên phát hành; sau đó bạn là chủ báo cáo.

Từ lúc này Dixi tự chạy lại báo cáo theo lịch, không cần AI. Đổi giờ ở thẻ **Schedule** (Lịch chạy).

## 5. Chia sẻ và phân quyền

Bấm vào dòng báo cáo, chọn thẻ **Sharing** (Chia sẻ).

![Thẻ Sharing: Ana xem vùng North, Ben xem vùng South](img/first-report-sharing.png)

1. **Report access** (Quyền xem báo cáo): thêm người hoặc nhóm, chọn vai trò **Viewer** (Người xem).
2. **Row-level security** (Phân quyền theo dòng (RLS)): chọn từng người và phần số liệu họ được thấy, rồi bấm **+ Add** (+ Thêm).
3. Bấm hình con mắt cạnh tên, rồi **Open as this person**, để xem đúng trang người đó sẽ thấy.
4. **Copy report link** (Chép liên kết báo cáo): gửi một địa chỉ cho tất cả.

![Cùng một địa chỉ: Ana thấy vùng North, Ben thấy vùng South](img/first-report-two-people.png)

> Không thấy khung **Row-level security** mà báo cáo cần chia theo người? **Đừng chia sẻ vội.** Báo cáo đó đang cho mọi người xem hết số
> liệu. Vào **Build with AI → Change a report** (Sửa báo cáo có sẵn), ghi «mỗi người chỉ thấy vùng của mình», rồi phát hành bản mới.

Người được thêm vào báo cáo nhưng chưa có quy tắc thì không thấy số nào.

## 6. Sửa một báo cáo đang dùng

Vào **Build with AI → Change a report** (Sửa báo cáo có sẵn). Bản sửa cũng là bản nháp: người xem vẫn dùng bản cũ tới khi bản mới được
phát hành. Hộp **Publish** cho biết công thức nào đổi và số nào khác đi. Cần quay lại thì mở thẻ **History** (Lịch sử), bấm
**Use this version** (Dùng phiên bản này).

## Khi có vấn đề

| Bạn thấy | Nên làm |
|---|---|
| **No files found in this answer** | Câu trả lời bị chép thiếu. Chép lại bằng nút **Copy** của khung chat. |
| **The answer is cut off** | Gõ «Viết tiếp đúng chỗ vừa dừng» vào khung chat, rồi dán cả hai phần theo thứ tự. |
| Số sai | Ghi rõ số đúng và cách tính vào **Requested change**. Quy ước dùng chung cho nhiều báo cáo thì ghi vào **Catalog → Handbook**. |
| Người xem mở ra không thấy số | Chưa có quy tắc cho người đó, hoặc giá trị không khớp số liệu (`North` khác `Miền Bắc`). |
| Báo cáo không làm mới | Mở thẻ **Activity** (Hoạt động) để xem lý do; quản trị viên xem thêm mục **Health** (Tình trạng). |

## Đọc thêm (tiếng Anh)

- Làm thử từng bước với số liệu mẫu, có sẵn câu trả lời để dán: [first-report.md](first-report.md)
- Phân quyền một lần cho mọi báo cáo, từ Excel hoặc hệ thống nhân sự: [data-scopes.md](data-scopes.md)
- Chuyển báo cáo từ Power BI, Tableau, Excel và đối chiếu số: [move-a-report.md](move-a-report.md)
