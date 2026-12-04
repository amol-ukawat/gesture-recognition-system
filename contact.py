
import json
import os

DATA_FILE = "contacts.json"


# Contact Class
class Contact:
    def __init__(self, name, phone, email=""):
        self.name = name.strip()
        self.phone = phone.strip()
        self.email = email.strip()

    def to_dict(self):
        return {
            "name": self.name,
            "phone": self.phone,
            "email": self.email
        }

    def __str__(self):
        email = self.email if self.email else "-"
        return f"{self.name:<20} {self.phone:<15} {email}"


# Trie Node
class TrieNode:
    def __init__(self):
        self.children = {}
        self.contacts = []


# Trie for Prefix Search
class Trie:
    def __init__(self):
        self.root = TrieNode()

    def insert(self, contact):
        node = self.root

        for ch in contact.name.lower():
            if ch not in node.children:
                node.children[ch] = TrieNode()
            node = node.children[ch]

        node.contacts.append(contact)

    def _find_node(self, prefix):
        node = self.root

        for ch in prefix.lower():
            if ch not in node.children:
                return None
            node = node.children[ch]

        return node

    def search_prefix(self, prefix):
        node = self._find_node(prefix)
        result = []

        if node:
            self._collect(node, result)

        return result

    def _collect(self, node, result):
        result.extend(node.contacts)

        for ch in sorted(node.children):
            self._collect(node.children[ch], result)

    def delete(self, contact):
        self._delete(self.root, contact, contact.name.lower(), 0)

    def _delete(self, node, contact, key, depth):
        if depth == len(key):
            if contact in node.contacts:
                node.contacts.remove(contact)

            return not node.contacts and not node.children

        ch = key[depth]
        child = node.children.get(ch)

        if child is None:
            return False

        if self._delete(child, contact, key, depth + 1):
            del node.children[ch]

        return not node.contacts and not node.children


# Hash Table with Chaining
class HashTable:
    def __init__(self, size=53):
        self.size = size
        self.count = 0
        self.table = [[] for _ in range(size)]

    def _hash(self, key):
        h = 0

        for ch in key:
            h = (h * 31 + ord(ch)) % self.size

        return h

    def insert(self, key, value):
        bucket = self.table[self._hash(key)]

        for k, _ in bucket:
            if k == key:
                return False

        bucket.append((key, value))
        self.count += 1

        if self.count / self.size > 0.75:
            self._resize()

        return True

    def get(self, key):
        bucket = self.table[self._hash(key)]

        for k, v in bucket:
            if k == key:
                return v

        return None

    def remove(self, key):
        bucket = self.table[self._hash(key)]

        for i, (k, _) in enumerate(bucket):
            if k == key:
                bucket.pop(i)
                self.count -= 1
                return True

        return False

    def _resize(self):
        old_table = self.table

        self.size = self.size * 2 + 1
        self.table = [[] for _ in range(self.size)]
        self.count = 0

        for bucket in old_table:
            for key, value in bucket:
                self.insert(key, value)

    def values(self):
        return [
            value
            for bucket in self.table
            for _, value in bucket
        ]


# Merge Sort
def merge_sort(arr):
    if len(arr) <= 1:
        return arr

    mid = len(arr) // 2

    left = merge_sort(arr[:mid])
    right = merge_sort(arr[mid:])

    return _merge(left, right)


def _merge(left, right):
    merged = []
    i = 0
    j = 0

    while i < len(left) and j < len(right):
        if left[i].name.lower() <= right[j].name.lower():
            merged.append(left[i])
            i += 1
        else:
            merged.append(right[j])
            j += 1

    merged.extend(left[i:])
    merged.extend(right[j:])

    return merged


# Binary Search
def binary_search(sorted_contacts, name):
    name = name.lower()

    low = 0
    high = len(sorted_contacts) - 1
    found = -1

    while low <= high:
        mid = (low + high) // 2
        mid_name = sorted_contacts[mid].name.lower()

        if mid_name == name:
            found = mid
            break
        elif mid_name < name:
            low = mid + 1
        else:
            high = mid - 1

    if found == -1:
        return []

    start = found
    end = found

    while start > 0 and sorted_contacts[start - 1].name.lower() == name:
        start -= 1

    while end < len(sorted_contacts) - 1 and sorted_contacts[end + 1].name.lower() == name:
        end += 1

    return sorted_contacts[start:end + 1]


# Dynamic Programming: Edit Distance
def edit_distance(a, b):
    m = len(a)
    n = len(b)

    dp = [[0] * (n + 1) for _ in range(m + 1)]

    for i in range(m + 1):
        dp[i][0] = i

    for j in range(n + 1):
        dp[0][j] = j

    for i in range(1, m + 1):
        for j in range(1, n + 1):
            if a[i - 1] == b[j - 1]:
                dp[i][j] = dp[i - 1][j - 1]
            else:
                dp[i][j] = 1 + min(
                    dp[i - 1][j],
                    dp[i][j - 1],
                    dp[i - 1][j - 1]
                )

    return dp[m][n]


# Contact Book Class
class ContactBook:
    def __init__(self):
        self.trie = Trie()
        self.phone_table = HashTable()
        self.recent = []

    def add(self, name, phone, email=""):
        if not name.strip() or not phone.strip():
            return False, "Name and phone cannot be empty."

        if not phone.strip().isdigit():
            return False, "Phone number must contain digits only."

        contact = Contact(name, phone, email)

        if not self.phone_table.insert(contact.phone, contact):
            existing = self.phone_table.get(contact.phone)
            return False, f"Duplicate number already saved for '{existing.name}'."

        self.trie.insert(contact)

        return True, "Contact added successfully."

    def delete(self, phone):
        contact = self.phone_table.get(phone.strip())

        if not contact:
            return False

        self.trie.delete(contact)
        self.phone_table.remove(contact.phone)

        return True

    def search_prefix(self, prefix):
        self._push_recent(prefix)
        return self.trie.search_prefix(prefix)

    def search_phone(self, phone):
        self._push_recent(phone)
        return self.phone_table.get(phone.strip())

    def sorted_contacts(self):
        return merge_sort(self.phone_table.values())

    def search_exact_name(self, name):
        self._push_recent(name)
        return binary_search(self.sorted_contacts(), name)

    def fuzzy_search(self, name, max_dist=2):
        self._push_recent(name)
        name = name.lower()

        matches = []

        for contact in self.phone_table.values():
            distance = edit_distance(name, contact.name.lower())

            if distance <= max_dist:
                matches.append((distance, contact))

        matches.sort(key=lambda x: x[0])

        return [contact for _, contact in matches]

    # Stack for Recent Searches
    def _push_recent(self, query):
        self.recent.append(query)

        if len(self.recent) > 5:
            self.recent.pop(0)

    def recent_searches(self):
        return list(reversed(self.recent))

    # Save Contacts
    def save(self, filename=DATA_FILE):
        with open(filename, "w", encoding="utf-8") as file:
            json.dump(
                [c.to_dict() for c in self.phone_table.values()],
                file,
                indent=2
            )

    # Load Contacts
    def load(self, filename=DATA_FILE):
        if not os.path.exists(filename):
            return

        with open(filename, "r", encoding="utf-8") as file:
            data = json.load(file)

        for contact in data:
            self.add(
                contact["name"],
                contact["phone"],
                contact.get("email", "")
            )


# Display Contacts
def print_contacts(contacts):
    if not contacts:
        print("  No contacts found.")
        return

    print(f"\n  {'Name':<20} {'Phone':<15} Email")
    print("  " + "-" * 50)

    for contact in contacts:
        print("  " + str(contact))


# Main Program
def main():
    book = ContactBook()
    book.load()

    menu = """
========== CONTACT BOOK ==========

1. Add Contact
2. Search by Name Prefix
3. Search by Phone Number
4. Search by Exact Name
5. Fuzzy Search
6. Delete Contact
7. Show All Contacts (Sorted)
8. Recent Searches
9. Save and Exit

==================================
"""

    while True:
        print(menu)
        choice = input("Enter choice: ").strip()

        if choice == "1":
            name = input("Enter name: ")
            phone = input("Enter phone: ")
            email = input("Enter email (optional): ")

            ok, message = book.add(name, phone, email)

            print("  [OK] " + message if ok else "  [X] " + message)

        elif choice == "2":
            prefix = input("Enter name prefix: ")
            print_contacts(book.search_prefix(prefix))

        elif choice == "3":
            phone = input("Enter phone number: ")
            contact = book.search_phone(phone)

            print_contacts([contact] if contact else [])

        elif choice == "4":
            name = input("Enter full name: ")
            print_contacts(book.search_exact_name(name))

        elif choice == "5":
            name = input("Enter name (typos allowed): ")
            print_contacts(book.fuzzy_search(name))

        elif choice == "6":
            phone = input("Enter phone number to delete: ")

            if book.delete(phone):
                print("  Contact deleted successfully.")
            else:
                print("  Contact not found.")

        elif choice == "7":
            print_contacts(book.sorted_contacts())

        elif choice == "8":
            recent = book.recent_searches()

            print(
                "  Recent searches:",
                ", ".join(recent) if recent else "None"
            )

        elif choice == "9":
            book.save()
            print("Contacts saved. Goodbye!")
            break

        else:
            print("  Invalid choice. Please try again.")


if __name__ == "__main__":
    main()
